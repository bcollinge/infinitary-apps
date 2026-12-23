/*
 * Starts a crew session's program on a Mac so that its crash, and that of
 * anything it starts, shows no "quit unexpectedly" message
 * (docs/silent-launches.md, "Crash messages").
 *
 * macOS runs two crash reporters. A login session's programs inherit crash
 * ports that lead to the signed-in user's one, which shows the message. With
 * both ports cleared, the crash goes to the system's one, which saves its
 * report and never shows a message. Both must go: a program with a crash
 * handler of its own, as Chrome has, passes the crash on through the second.
 *
 *   infinitary-quiet-crash [-a NAME] [-e FD] PROGRAM [ARGUMENT...]
 *
 * It becomes PROGRAM in its own process, so the process number, signals, open
 * files and exit status are the program's own. NAME is the program's
 * argv[0]. When macOS refuses PROGRAM, FD gets the error's number in decimal
 * and nothing is printed; FD is closed once PROGRAM runs.
 */
#include <errno.h>
#include <fcntl.h>
#include <mach/mach.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <unistd.h>

int main(int argc, char **argv) {
  const char *name = NULL;
  int report = -1;
  int option;
  while ((option = getopt(argc, argv, "a:e:")) != -1) {
    if (option == 'a') name = optarg;
    else if (option == 'e') report = atoi(optarg);
    else return 64;
  }
  if (optind >= argc) return 64;
  const char *program = argv[optind];
  char **arguments = argv + optind;
  if (name) arguments[0] = (char *)name;
  if (report >= 0) fcntl(report, F_SETFD, FD_CLOEXEC);

  /* Refused or not, the program runs: a message is better than no program. */
  task_set_exception_ports(mach_task_self(), EXC_MASK_CRASH | EXC_MASK_CORPSE_NOTIFY,
                           MACH_PORT_NULL, EXCEPTION_DEFAULT, THREAD_STATE_NONE);

  /* execvp hands a file that is no program to /bin/sh, which would hide the refusal FD is for. */
  if (report >= 0) execv(program, arguments);
  else execvp(program, arguments);

  int refused = errno;
  if (report >= 0) dprintf(report, "%d", refused);
  else fprintf(stderr, "%s: %s\n", program, strerror(refused));
  return refused == ENOENT ? 127 : 126;
}
