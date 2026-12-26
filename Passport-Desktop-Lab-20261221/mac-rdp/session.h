#pragma once
#include <stdint.h>

enum
{
    LAB_WIDTH = 1136,
    LAB_HEIGHT = 700
};
enum
{
    MOVE = 0,
    BUTTON = 1,
    SCAN = 2,
    UNICODE_KEY = 3
};
enum
{
    NORMAL_CLOSE = 0,
    NO_FRAME = 20,
    CONNECTION_FAILED,
    BAD_CERTIFICATE,
    DISPLAY_CHANGED,
    DISPLAY_ERROR,
    INTERRUPTED,
    CANCELLED,
    PROFILE_ERROR
};

// One connection per process. The caller runs startView on a worker thread.
int setTarget(const char *address, const char *expectedName, const char *certificate);
int startView(void);
void stopView(void);
void commandView(int kind, int flags, int x, int y);

int loginUI(char **username, char **password);
int showFrame(const unsigned char *pixels, int width, int height, int stride);
void noteUI(int ready);

// A fixed-size GDI-only diagnostic profile. The VM must select NLA (HYBRID).
// Only the isolated loopback sample uses TLS without an OS account.
static inline int labProfileAllowed(int local, uint32_t protocol, int pinned,
                                    int prompted, int gdi, int unexpected)
{
    return pinned && gdi && !unexpected &&
           (local ? (protocol == 1 && !prompted) : (protocol == 2 && prompted));
}

static inline int labFrameExpired(uint64_t now, uint64_t deadline, unsigned shown)
{
    return shown == 0 && deadline != 0 && now >= deadline;
}
