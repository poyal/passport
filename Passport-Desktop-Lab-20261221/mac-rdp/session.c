#include "session.h"
#include <freerdp/freerdp.h>
#include <freerdp/gdi/gdi.h>
#include <freerdp/input.h>
#include <freerdp/settings.h>
#include <freerdp/update.h>
#include <winpr/synch.h>
#include <openssl/pem.h>
#include <openssl/x509v3.h>
#include <arpa/inet.h>
#include <pthread.h>
#include <stdatomic.h>
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <time.h>

#ifdef LOOPBACK_TEST
#define RDP_PORT 43989
#define FIRST_FRAME_MS 1600
#else
#define RDP_PORT 3389
#define FIRST_FRAME_MS 8000
#endif

static char host[INET_ADDRSTRLEN], expected[256];
static unsigned char pinned[32];
static int configured, verified, requested, failed, connected;
static atomic_int overflow;
static unsigned frames, keys, clicks;
// This fixed-size diagnostic requires complete coverage before enabling input.
// A bounding box alone cannot distinguish disjoint updates from a full frame.
static uint8_t covered[(LAB_WIDTH * LAB_HEIGHT + 7) / 8];
static unsigned missingPixels = LAB_WIDTH * LAB_HEIGHT;
static uint64_t firstDeadline;
static atomic_int closing, ready, attempted;
typedef struct
{
    int kind, flags, x, y;
} Command;
static Command pending[256];
static size_t used;
static pthread_mutex_t queueLock = PTHREAD_MUTEX_INITIALIZER;

static uint64_t nowMs(void)
{
    struct timespec t;
    clock_gettime(CLOCK_MONOTONIC, &t);
    return (uint64_t)t.tv_sec * 1000 + t.tv_nsec / 1000000;
}

static int digest(X509 *cert, unsigned char *hash)
{
    unsigned n = 0;
    return cert && X509_digest(cert, EVP_sha256(), hash, &n) && n == 32;
}

int setTarget(const char *address, const char *name, const char *certFile)
{
    struct in_addr ip;
    if (configured || !address || !name || !certFile || !name[0] ||
        strlen(name) >= sizeof(expected) || inet_pton(AF_INET, address, &ip) != 1)
        return 0;
#ifdef LOOPBACK_TEST
    if (strcmp(address, "127.0.0.1") || strcmp(name, "localhost"))
        return 0;
#else
    // No default target. Pin each approved isolated test VM at build time.
#ifndef RDP_TEST_VM
    return 0;
#else
    if (strcmp(address, RDP_TEST_VM))
        return 0;
#endif
#endif
    BIO *file = BIO_new_file(certFile, "rb");
    if (!file)
        return 0;
    X509 *cert = PEM_read_bio_X509(file, NULL, NULL, NULL);
    BIO_free(file);
    configured = digest(cert, pinned);
    X509_free(cert);
    if (!configured)
        return 0;
    strcpy(host, address);
    strcpy(expected, name);
    return 1;
}

static int verify(freerdp *f, const BYTE *data, size_t size, const char *address, UINT16 port,
                  DWORD flags)
{
    (void)f;
    verified = 0;
    if (!configured || !address || strcmp(address, host) || port != RDP_PORT ||
        flags & (VERIFY_CERT_FLAG_GATEWAY | VERIFY_CERT_FLAG_REDIRECT) || !data || !size ||
        size > 65536)
        return 0;
    BIO *b = BIO_new_mem_buf(data, (int)size);
    X509 *peer = b ? PEM_read_bio_X509(b, NULL, NULL, NULL) : NULL;
    BIO_free(b);
    unsigned char hash[32];
    unsigned nameFlags = X509_CHECK_FLAG_NO_WILDCARDS;
    if (peer && X509_get_ext_by_NID(peer, NID_subject_alt_name, -1) < 0)
        nameFlags |= X509_CHECK_FLAG_ALWAYS_CHECK_SUBJECT;
    verified = digest(peer, hash) && CRYPTO_memcmp(hash, pinned, 32) == 0 &&
               X509_cmp_current_time(X509_get0_notBefore(peer)) < 0 &&
               X509_cmp_current_time(X509_get0_notAfter(peer)) > 0 &&
               X509_check_host(peer, expected, 0, nameFlags, NULL) == 1;
    X509_free(peer);
    if (!verified)
        failed = BAD_CERTIFICATE;
    printf("certificate_match=%d\n", verified);
    return verified ? 2 : 0;
}

static BOOL auth(freerdp *f, char **name, char **pass, char **domain, rdp_auth_reason why)
{
    (void)f;
    if (!verified || why != AUTH_NLA || requested || closing)
        return FALSE;
    requested = 1;
    char *u = NULL, *p = NULL;
    if (!loginUI(&u, &p))
        return FALSE;
    free(*name);
    free(*domain);
    free(*pass);
    *name = u;
    *pass = p;
    *domain = strdup("MicrosoftAccount");
    return *domain != NULL;
}

void stopView(void) { closing = 1; }

void commandView(int kind, int flags, int x, int y)
{
    if (!ready || closing || overflow)
        return;
    pthread_mutex_lock(&queueLock);
    if (!ready || closing || overflow)
    {
        pthread_mutex_unlock(&queueLock);
        return;
    }
    if (used && kind == MOVE && pending[used - 1].kind == MOVE)
        used--;
    if (used < 256)
        pending[used++] = (Command){kind, flags, x, y};
    else
        overflow = 1;
    pthread_mutex_unlock(&queueLock);
}

static int flushInput(rdpInput *in)
{
    if (!ready || closing)
        return 1;
    Command list[256];
    pthread_mutex_lock(&queueLock);
    size_t count = used;
    memcpy(list, pending, count * sizeof(Command));
    used = 0;
    pthread_mutex_unlock(&queueLock);
    for (size_t i = 0; i < count && !closing && ready && !overflow; ++i)
    {
        Command c = list[i];
        BOOL ok = FALSE;
        if (c.kind == BUTTON || c.kind == MOVE)
        {
            if (c.x < 0 || c.y < 0 || c.x >= LAB_WIDTH || c.y >= LAB_HEIGHT)
                continue;
            UINT16 flags = c.kind == MOVE ? PTR_FLAGS_MOVE
                                          : ((c.flags & 2 ? PTR_FLAGS_BUTTON2 : PTR_FLAGS_BUTTON1) |
                                             (c.flags & 1 ? PTR_FLAGS_DOWN : 0));
            ok = freerdp_input_send_mouse_event(in, flags, c.x, c.y);
            if (ok && c.kind == BUTTON && (c.flags & 1))
                clicks++;
        }
        else if (c.kind == SCAN)
        {
            ok = freerdp_input_send_keyboard_event_ex(in, TRUE, FALSE, c.x) &&
                 freerdp_input_send_keyboard_event_ex(in, FALSE, FALSE, c.x);
            if (ok)
                keys++;
        }
        else if (c.kind == UNICODE_KEY)
        {
            ok = freerdp_input_send_unicode_keyboard_event(in, 0, c.x) &&
                 freerdp_input_send_unicode_keyboard_event(in, KBD_FLAGS_RELEASE, c.x);
            if (ok)
                keys++;
        }
        if (!ok)
            return 0;
    }
    return 1;
}

static BOOL begin(rdpContext *c)
{
    rdpGdi *g = c->gdi;
    if (!g || !g->primary || !g->primary->hdc || !g->primary->hdc->hwnd ||
        !g->primary->hdc->hwnd->invalid)
        return FALSE;
    g->primary->hdc->hwnd->invalid->null = TRUE;
    g->primary->hdc->hwnd->ninvalid = 0;
    return TRUE;
}

static int collectFirstFrame(const GDI_WND *wnd)
{
    if (wnd->ninvalid < 0 || (UINT32)wnd->ninvalid > wnd->count ||
        (wnd->ninvalid && !wnd->cinvalid))
        return 0;
    for (int i = 0; i < wnd->ninvalid && missingPixels; ++i)
    {
        const GDI_RGN *r = &wnd->cinvalid[i];
        if (r->x < 0 || r->y < 0 || r->w <= 0 || r->h <= 0 ||
            r->w > LAB_WIDTH - r->x || r->h > LAB_HEIGHT - r->y)
            return 0;
        if (labFrameExpired(nowMs(), firstDeadline, frames))
            break;
        for (int y = r->y; y < r->y + r->h; ++y)
        {
            unsigned p = (unsigned)(y * LAB_WIDTH + r->x);
            for (int j = 0; j < r->w; ++j, ++p)
            {
                const uint8_t bit = (uint8_t)(1u << (p & 7));
                if (!(covered[p >> 3] & bit))
                {
                    covered[p >> 3] |= bit;
                    missingPixels--;
                }
            }
        }
    }
    return 1;
}

static BOOL paint(rdpContext *c)
{
    rdpGdi *g = c->gdi;
    if (failed || closing)
        return TRUE;
    if (labFrameExpired(nowMs(), firstDeadline, frames))
    {
        failed = NO_FRAME;
        return TRUE;
    }
    if (!g || !g->primary_buffer || !g->primary || !g->primary->hdc || !g->primary->hdc->hwnd ||
        !g->primary->hdc->hwnd->invalid)
    {
        failed = DISPLAY_ERROR;
        return TRUE;
    }
    if (g->primary->hdc->hwnd->invalid->null)
        return TRUE;
    if (g->width != LAB_WIDTH || g->height != LAB_HEIGHT || g->stride < LAB_WIDTH * 4 ||
        g->stride > LAB_WIDTH * 4 + 256)
    {
        failed = DISPLAY_CHANGED;
        return FALSE;
    }
    if (!frames)
    {
        if (!collectFirstFrame(g->primary->hdc->hwnd))
        {
            failed = DISPLAY_ERROR;
            return TRUE;
        }
        if (missingPixels)
            return TRUE;
    }
    if (!showFrame(g->primary_buffer, g->width, g->height, g->stride))
    {
        // Defer shutdown to the outer loop so the peer receives a close request.
        failed = DISPLAY_ERROR;
        return TRUE;
    }
    if (labFrameExpired(nowMs(), firstDeadline, frames))
    {
        failed = NO_FRAME;
        return TRUE;
    }
    frames++;
    if (!ready && !closing)
    {
        ready = 1;
        noteUI(1);
        puts("first_frame=presented");
    }
    return TRUE;
}

static BOOL resize(rdpContext *c)
{
    rdpSettings *s = c->settings;
    if (freerdp_settings_get_uint32(s, FreeRDP_DesktopWidth) == LAB_WIDTH &&
        freerdp_settings_get_uint32(s, FreeRDP_DesktopHeight) == LAB_HEIGHT)
        return TRUE;
    failed = DISPLAY_CHANGED;
    return FALSE;
}

static BOOL after(freerdp *f)
{
    rdpSettings *s = f->context->settings;
#ifdef LOOPBACK_TEST
    const int local = 1;
#else
    const int local = 0;
#endif
#define FEATURE(name) freerdp_settings_get_bool(s, FreeRDP_##name)
    const int unexpected = FEATURE(SupportGraphicsPipeline) || FEATURE(GfxH264) ||
        FEATURE(GfxAVC444) || FEATURE(GfxAVC444v2) || FEATURE(DynamicResolutionUpdate) ||
        FEATURE(AutoReconnectionEnabled) || FEATURE(UseMultimon) || FEATURE(DeviceRedirection) ||
        FEATURE(RedirectClipboard) || FEATURE(RedirectDrives);
    if (!labProfileAllowed(local, freerdp_settings_get_uint32(s, FreeRDP_SelectedProtocol),
                           verified, requested, FEATURE(SoftwareGdi), unexpected))
    {
        failed = PROFILE_ERROR;
        return FALSE;
    }
#undef FEATURE
    if (!resize(f->context) || !gdi_init(f, PIXEL_FORMAT_BGRA32))
        return FALSE;
    firstDeadline = nowMs() + FIRST_FRAME_MS;
    f->context->update->BeginPaint = begin;
    f->context->update->EndPaint = paint;
    f->context->update->DesktopResize = resize;
    return TRUE;
}

static void ended(freerdp *f)
{
    ready = 0;
    if (f->context->gdi)
        gdi_free(f);
}

static int profile(rdpSettings *s)
{
#define B(field, v)                                                                                \
    if (!freerdp_settings_set_bool(s, FreeRDP_##field, v))                                         \
    return 0
#define I(field, v)                                                                                \
    if (!freerdp_settings_set_uint32(s, FreeRDP_##field, v))                                       \
    return 0
    if (!freerdp_settings_set_string(s, FreeRDP_ServerHostname, host))
        return 0;
    I(ServerPort, RDP_PORT);
    I(DesktopWidth, LAB_WIDTH);
    I(DesktopHeight, LAB_HEIGHT);
    I(ColorDepth, 32);
    I(TcpConnectTimeout, 6000);
    B(ExternalCertificateManagement, TRUE);
    B(CertificateCallbackPreferPEM, TRUE);
    B(Authentication, TRUE);
    B(NegotiateSecurityLayer, TRUE);
    B(ExtSecurity, FALSE);
    B(RdpSecurity, FALSE);
#ifdef LOOPBACK_TEST
    // The reference server supports TLS and has no operating-system accounts.
    B(NlaSecurity, FALSE);
    B(TlsSecurity, TRUE);
    B(NSCodec, TRUE); // Required by the upstream sample's test-icon renderer.
    if (!freerdp_settings_set_string(s, FreeRDP_Username, "lab-display") ||
        !freerdp_settings_set_string(s, FreeRDP_Password, "loopback-fixture-only"))
        return 0;
#else
    B(NlaSecurity, TRUE);
    B(TlsSecurity, FALSE);
#endif
    B(AutoReconnectionEnabled, FALSE);
    B(DeviceRedirection, FALSE);
    B(RedirectClipboard, FALSE);
    B(RedirectDrives, FALSE);
    B(RedirectPrinters, FALSE);
    B(RedirectSmartCards, FALSE);
    B(AudioPlayback, FALSE);
    B(AudioCapture, FALSE);
    B(NetworkAutoDetect, FALSE);
    B(UseMultimon, FALSE);
    B(SpanMonitors, FALSE);
    B(SupportMonitorLayoutPdu, FALSE);
    B(SupportDisplayControl, FALSE);
    B(DynamicResolutionUpdate, FALSE);
    B(DesktopResize, FALSE);
    B(SoftwareGdi, TRUE);
    B(SupportGraphicsPipeline, FALSE);
    B(GfxH264, FALSE);
    B(GfxAVC444, FALSE);
    B(GfxAVC444v2, FALSE);
    B(VideoDisable, TRUE);
    return 1;
#undef B
#undef I
}

int startView(void)
{
    setbuf(stdout, NULL);
    if (!configured || atomic_exchange(&attempted, 1))
        return PROFILE_ERROR;
    freerdp *f = freerdp_new();
    if (!f || !freerdp_context_new(f))
    {
        if (f)
            freerdp_free(f);
        return PROFILE_ERROR;
    }
    f->VerifyX509Certificate = verify;
    f->AuthenticateEx = auth;
    f->PostConnect = after;
    f->PostDisconnect = ended;
    rdpContext *c = f->context;
    int rc = PROFILE_ERROR;
    if (!profile(c->settings))
        goto done;
    rc = CONNECTION_FAILED;
    if (closing)
    {
        rc = CANCELLED;
        goto done;
    }
    if (!freerdp_connect(f))
        goto done;
    connected = 1;
    if (!ready)
        noteUI(0);
    if (!firstDeadline)
        failed = PROFILE_ERROR;
    rc = INTERRUPTED;
    while (!closing && !overflow && !failed && !freerdp_shall_disconnect_context(c))
    {
        if (labFrameExpired(nowMs(), firstDeadline, frames))
            break;
        HANDLE handles[64];
        DWORD n = freerdp_get_event_handles(c, handles, 64);
        if (!n || n > 64)
            break;
        DWORD w = WaitForMultipleObjects(n, handles, FALSE, 15);
        if (w == WAIT_FAILED || (w != WAIT_TIMEOUT && !freerdp_check_event_handles(c)))
            break;
        if (failed || overflow || !flushInput(c->input))
            break;
    }
    ready = 0;
    if (!frames)
        rc = NO_FRAME;
    if (closing)
        rc = frames ? NORMAL_CLOSE : CANCELLED;
    if (overflow)
        rc = INTERRUPTED;
    // 3.35 sends the protocol's user-requested shutdown after a local cancellation.
    if (closing || overflow || failed || labFrameExpired(nowMs(), firstDeadline, frames))
    {
        if (!freerdp_abort_connect_context(c) && rc == NORMAL_CLOSE)
            rc = INTERRUPTED;
    }
    if (!freerdp_disconnect(f) && rc == NORMAL_CLOSE)
        rc = INTERRUPTED;
done:
    ready = 0;
    if (failed)
        rc = failed;
    printf("transport=%d frames=%u keys=%u clicks=%u result=%d\n", connected, frames, keys, clicks,
           rc);
    freerdp_context_free(f);
    freerdp_free(f);
    return rc;
}
