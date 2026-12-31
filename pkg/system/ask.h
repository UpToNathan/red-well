// What the system asks for, waiting to be fetched. The numbers are read in pkg/remote/native.blood.
#include <stdatomic.h>
#include <stdint.h>

enum { ASK_PLAY = 1, ASK_PAUSE, ASK_PLAY_PAUSE, ASK_NEXT, ASK_PREVIOUS, ASK_SKIP, ASK_GO_TO, ASK_SPEED, ASK_SHOW, ASK_TOGGLE, ASK_QUIT };
enum { NOW_OPEN = 1, NOW_PLAYING = 2, NOW_SHOWN = 4, NOW_TRAY = 8 };

// Filled from any thread, one at a time (`asking`); emptied by the main thread.
static struct { uint32_t what; int64_t value; } asks[32];
static atomic_uint asked, answered;
static atomic_flag asking = ATOMIC_FLAG_INIT;

static void want(uint32_t what, int64_t value) {
    while (atomic_flag_test_and_set(&asking)) {}
    unsigned at = atomic_load(&asked);
    // Nobody fetches them: the newest are of no more use than the oldest.
    if (at - atomic_load(&answered) < 32) {
        asks[at % 32].what = what;
        asks[at % 32].value = value;
        atomic_store(&asked, at + 1);
    }
    atomic_flag_clear(&asking);
}

uint32_t redwell_system_ask(int64_t *value) {
    unsigned at = atomic_load(&answered);
    if (at == atomic_load(&asked)) return 0;
    uint32_t what = asks[at % 32].what;
    *value = asks[at % 32].value;
    atomic_store(&answered, at + 1);
    return what;
}
