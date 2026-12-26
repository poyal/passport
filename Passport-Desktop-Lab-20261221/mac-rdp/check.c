#include "session.h"
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <pthread.h>
#include <unistd.h>
#include <stdatomic.h>
#include <signal.h>

#ifndef LOOPBACK_TEST
#error The fixture must use loopback.
#endif

static atomic_int displayed, observed;
static int uiFail, cancelEarly;
static int badSize;
static atomic_int nonUniform;
static atomic_int stop;
static unsigned authCalls;

int loginUI(char **user, char **pass)
{
    (void)user;
    (void)pass;
    ++authCalls;
    return 0;
}

int showFrame(const unsigned char *data, int w, int h, int stride)
{
    if (uiFail)
        return 0;
    if (!data || w != LAB_WIDTH || h != LAB_HEIGHT || stride < w * 4)
    {
        badSize = 1;
        return 0;
    }
    for (int y = 0; y < h && !nonUniform; y += 3)
    {
        for (int x = 0; x < w; x += 3)
        {
            if (memcmp(data, data + y * stride + x * 4, 3) != 0)
            {
                nonUniform = 1;
                break;
            }
        }
    }
    observed++;
    return 1;
}

void noteUI(int ready)
{
    if (ready)
        displayed = 1;
}

static void *drive(void *ctx)
{
    (void)ctx;
    if (cancelEarly)
    {
        usleep(750000);
        stopView();
        return NULL;
    }
    for (int i = 0; !displayed && !stop && i < 500; i++)
        usleep(10000);
    if (!displayed || stop)
        return NULL;
    commandView(MOVE, 0, 133, 133);
    commandView(BUTTON, 1, 133, 133);
    commandView(BUTTON, 0, 133, 133);
    commandView(SCAN, 0, 0x1e, 0);
    usleep(380000);
    stopView();
    return NULL;
}

int main(int argc, char **argv)
{
    if (argc != 3)
        return 60;
    alarm(12);
    cancelEarly = !strcmp(argv[2], "cancel");
    uiFail = !strcmp(argv[2], "draw-failure");
    if (setTarget("192.0.2.1", "localhost", argv[1]))
        return 61;
    if (!setTarget("127.0.0.1", "localhost", argv[1]))
        return 62;
    commandView(SCAN, 0, 0x1e, 0); // Must be discarded before display.
    commandView(BUTTON, 1, 2, 1);
    pthread_t thread;
    if (pthread_create(&thread, NULL, drive, NULL))
        return 63;
    int rc = startView();
    stop = 1;
    pthread_join(thread, NULL);
    int refused = startView() == PROFILE_ERROR;
    printf("present=%d observed=%d varied_pixels=%d bad_size=%d auth=%u retry_refused=%d\n",
           displayed, observed, nonUniform, badSize, authCalls, refused);
    if (!refused || badSize || authCalls)
        return 64;
    if (!rc && !observed)
        return 65;
    return rc;
}
