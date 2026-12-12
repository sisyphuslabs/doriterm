/*
 * LD_PRELOAD shim for tests/relay/wake-bench.ts: moves one process's wall clock without touching the system clock.
 * CLOCK_SHIFT_FILE names a file holding one integer, a shift in ns, re-read at most every 20 ms; CLOCK_REALTIME and
 * CLOCK_REALTIME_COARSE read their real value plus it. Bun reads its monotonic clock without going through libc, so
 * only the wall clock can be moved this way: a jump of the wall clock alone is what a real suspend on Linux shows a
 * process (its monotonic clock stops for the suspend), and what NTP or a manual change shows one with no sleep at all.
 *
 *   cc -shared -fPIC -O2 -o clock-shift.so clock-shift.c -ldl
 */
#define _GNU_SOURCE
#include <dlfcn.h>
#include <stdio.h>
#include <stdlib.h>
#include <time.h>

typedef int (*clock_gettime_fn)(clockid_t, struct timespec *);

static clock_gettime_fn real_clock_gettime;
static long long wall_shift;
static long long read_at = -1;

static long long ns_of(const struct timespec *ts) { return (long long)ts->tv_sec * 1000000000LL + ts->tv_nsec; }

static void refresh(void) {
  struct timespec now;
  real_clock_gettime(CLOCK_MONOTONIC, &now);
  long long at = ns_of(&now);
  if (read_at >= 0 && at - read_at < 20000000LL) return;
  read_at = at;
  const char *path = getenv("CLOCK_SHIFT_FILE");
  if (path == NULL) return;
  FILE *file = fopen(path, "r");
  if (file == NULL) return;
  long long shift = 0;
  if (fscanf(file, "%lld", &shift) == 1) wall_shift = shift;
  fclose(file);
}

int clock_gettime(clockid_t clock, struct timespec *ts) {
  if (real_clock_gettime == NULL) real_clock_gettime = (clock_gettime_fn)dlsym(RTLD_NEXT, "clock_gettime");
  int result = real_clock_gettime(clock, ts);
  if (result != 0 || (clock != CLOCK_REALTIME && clock != CLOCK_REALTIME_COARSE)) return result;
  refresh();
  long long ns = ns_of(ts) + wall_shift;
  ts->tv_sec = ns / 1000000000LL;
  ts->tv_nsec = ns % 1000000000LL;
  return result;
}
