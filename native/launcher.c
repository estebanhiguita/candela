// The program Chrome starts. macOS never asks the owner about a program of its
// own, such as /usr/bin/python3: it refuses at once. It does ask about this one,
// and the answer also covers the Python process that it starts and waits for.
//
// PROGRAM holds the code, the folder and the extension ID. Being part of the
// signed file, none of them can change without losing the permission.
#include <fcntl.h>
#include <signal.h>
#include <spawn.h>
#include <sys/wait.h>
#include <unistd.h>

#include "program.h"  // static const unsigned char PYTHON[], PROGRAM[]

#define READER "import os\nwith os.fdopen(3, 'rb') as f: code = f.read()\nexec(compile(code, 'pestanas', 'exec'))"

int main(int argc, char **argv) {
  int code[2];
  if (pipe(code)) return 1;
  // Nothing from outside may choose what runs: no inherited variables or files.
  char *env[] = {"PATH=/usr/bin:/bin", 0};
  char *args[] = {(char *)PYTHON, "-IB", "-c", READER, argc > 1 ? argv[1] : 0, 0};
  posix_spawnattr_t attr;
  posix_spawn_file_actions_t files;
  posix_spawnattr_init(&attr);
  posix_spawnattr_setflags(&attr, POSIX_SPAWN_CLOEXEC_DEFAULT);
  posix_spawn_file_actions_init(&files);
  for (int fd = 0; fd < 3; fd++) posix_spawn_file_actions_addinherit_np(&files, fd);
  posix_spawn_file_actions_adddup2(&files, code[0], 3);
  pid_t child;
  if (posix_spawn(&child, args[0], &files, &attr, args, env)) return 1;
  close(code[0]);
  signal(SIGPIPE, SIG_IGN);
  for (size_t at = 0; at < sizeof PROGRAM;) {
    ssize_t sent = write(code[1], PROGRAM + at, sizeof PROGRAM - at);
    if (sent <= 0) break;
    at += sent;
  }
  close(code[1]);
  int status;
  if (waitpid(child, &status, 0) < 0) return 1;
  return WIFEXITED(status) ? WEXITSTATUS(status) : 1;
}
