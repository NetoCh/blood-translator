// A small sampling profiler. Load it with LD_PRELOAD; it writes where the program was, every millisecond of
// processor time, to $SAMPLER_OUT: one line per sample, innermost address first, relative to the program.
#define _GNU_SOURCE
#include <execinfo.h>
#include <link.h>
#include <signal.h>
#include <stdio.h>
#include <stdlib.h>
#include <sys/time.h>
#include <ucontext.h>

enum { DEEP = 24, MOST = 60000 };
static void *stacks[MOST][DEEP];
static unsigned char depths[MOST];
static volatile int used;
static uintptr_t base;

static void tick(int signal, siginfo_t *info, void *context) {
  (void)signal; (void)info;
  int at = __sync_fetch_and_add(&used, 1);
  if (at >= MOST) return;
  void *all[DEEP + 3];
  int n = backtrace(all, DEEP + 3);
  // The first three frames are this function, the signal trampoline and the place itself, which the context knows exactly.
  stacks[at][0] = (void *)((ucontext_t *)context)->uc_mcontext.gregs[REG_RIP];
  int deep = 1;
  for (int i = 3; i < n && deep < DEEP; i++) stacks[at][deep++] = all[i];
  depths[at] = (unsigned char)deep;
}

static int first(struct dl_phdr_info *info, size_t size, void *data) { (void)size; (void)data; base = info->dlpi_addr; return 1; }

__attribute__((constructor)) static void start(void) {
  void *warm[4];
  backtrace(warm, 4); // loads what backtrace needs before a signal can arrive
  dl_iterate_phdr(first, NULL);
  static char stack[1 << 18];
  stack_t other = { .ss_sp = stack, .ss_size = sizeof stack };
  sigaltstack(&other, NULL);
  struct sigaction action = { .sa_sigaction = tick, .sa_flags = SA_SIGINFO | SA_RESTART | SA_ONSTACK };
  sigaction(SIGPROF, &action, NULL);
  struct itimerval every = { { 0, 1000 }, { 0, 1000 } };
  setitimer(ITIMER_PROF, &every, NULL);
}

__attribute__((destructor)) static void stop(void) {
  struct itimerval never = { { 0, 0 }, { 0, 0 } };
  setitimer(ITIMER_PROF, &never, NULL);
  const char *path = getenv("SAMPLER_OUT");
  FILE *out = path ? fopen(path, "w") : NULL;
  if (!out) return;
  int n = used < MOST ? used : MOST;
  for (int i = 0; i < n; i++) {
    for (int k = 0; k < depths[i]; k++) fprintf(out, "%lx ", (unsigned long)((uintptr_t)stacks[i][k] - base));
    fputc('\n', out);
  }
  fclose(out);
}
