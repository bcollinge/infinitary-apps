/*
 * The `open` on a crewmate's search path on a Mac (docs/silent-launches.md).
 *
 * The variables that keep a crew session's apps out of the Dock
 * (SILENT_LAUNCH_VARIABLES, src/core/hostEnv.ts) do not reach an app that
 * /usr/bin/open starts: LaunchServices starts it with an icon first. This
 * program takes open's own flags and asks LaunchServices to open the same
 * things as a UI element, which has no Dock icon, without bringing it
 * forward. `--show` runs the real open instead, for what the person asked to
 * see.
 *
 * Both variables are unset here before the first LaunchServices call: with
 * them, this process never checks in and its request times out. The opened
 * app does not get them either, so opening it again normally gives it its
 * Dock icon back.
 *
 * The launch option and the call are private to LaunchServices; /usr/bin/open
 * makes the same call with the other options used here.
 *
 * scripts/build-open-launcher.ts builds it, for both Mac chips in one file,
 * when `pnpm install` runs on a Mac.
 */
#import <Cocoa/Cocoa.h>
#import <UniformTypeIdentifiers/UniformTypeIdentifiers.h>
#include <fcntl.h>
#include <mach/machine.h>
#include <sys/event.h>
#include <unistd.h>

extern char **environ;

extern const CFStringRef _kLSOpenOptionUIElementLaunchKey;
extern const CFStringRef _kLSOpenOptionActivateKey;
extern const CFStringRef _kLSOpenOptionHideKey;
extern const CFStringRef _kLSOpenOptionPreferRunningInstanceKey;
extern const CFStringRef _kLSOpenOptionArgumentsKey;
extern const CFStringRef _kLSOpenOptionEnvironmentVariablesKey;
extern const CFStringRef _kLSOpenOptionLaunchStdInPathKey;
extern const CFStringRef _kLSOpenOptionLaunchStdOutPathKey;
extern const CFStringRef _kLSOpenOptionLaunchStdErrPathKey;
extern const CFStringRef _kLSOpenOptionArchitectureKey;
extern const CFStringRef _kLSOpenOptionArchitectureSubtypeKey;
extern void _LSOpenURLsWithCompletionHandler(CFArrayRef urls, CFURLRef application,
                                             CFDictionaryRef options,
                                             void (^done)(const void *asn, Boolean running,
                                                          CFErrorRef error));
extern void _LSASNExtractHighAndLowParts(const void *asn, UInt32 *high, UInt32 *low);

static const char *const SILENT[] = {"__LSDONTCONNECTTOLAUNCHSERVICESD", "LSDONOTABORTIFNOASN"};

/* Tells an app a crew session opened that it was one; --show takes it off. */
static const char *const CREW_LAUNCH = "INFINITARY_CREW_LAUNCH";

static void unsilence(void) {
  for (size_t i = 0; i < sizeof SILENT / sizeof *SILENT; i++) unsetenv(SILENT[i]);
}

static int fail(NSString *message) {
  fprintf(stderr, "open: %s\n", message.UTF8String);
  return 1;
}

/* The real open, with the caller's words. */
static int realOpen(char **argv) {
  argv[0] = "/usr/bin/open";
  execv(argv[0], argv);
  perror("open");
  return 126;
}

static NSString *absolute(NSString *path) {
  return [NSURL fileURLWithPath:path.stringByExpandingTildeInPath].path;
}

/* The stream options take file URLs, and connect only to files that exist. */
static NSURL *outputFile(NSString *path) {
  NSString *full = absolute(path);
  int file = open(full.fileSystemRepresentation, O_WRONLY | O_CREAT, 0666);
  if (file >= 0) close(file);
  return [NSURL fileURLWithPath:full];
}

static NSURL *applicationNamed(NSString *name) {
  if ([name containsString:@"/"]) {
    return [NSFileManager.defaultManager fileExistsAtPath:name] ? [NSURL fileURLWithPath:name]
                                                                : nil;
  }
#pragma clang diagnostic push
#pragma clang diagnostic ignored "-Wdeprecated-declarations"
  /* The only lookup by name; open's own is private. */
  NSString *path = [NSWorkspace.sharedWorkspace fullPathForApplication:name];
#pragma clang diagnostic pop
  return path ? [NSURL fileURLWithPath:path] : nil;
}

static NSURL *applicationWithIdentifier(NSString *identifier) {
  return [NSWorkspace.sharedWorkspace URLForApplicationWithBundleIdentifier:identifier];
}

typedef struct {
  BOOL wait, fresh, newInstance, hidden, fromStdin;
} Flags;

static int isAppBundle(NSURL *url) {
  NSNumber *application = nil;
  [url getResourceValue:&application forKey:NSURLIsApplicationKey error:NULL];
  return application.boolValue;
}

/* Waits until every one of these processes has ended; NO when it cannot watch one. */
static BOOL waitForExit(NSArray<NSNumber *> *pids) {
  int queue = kqueue();
  if (queue < 0) return NO;
  NSUInteger watched = 0;
  for (NSNumber *pid in pids) {
    struct kevent change;
    EV_SET(&change, pid.intValue, EVFILT_PROC, EV_ADD, NOTE_EXIT, 0, NULL);
    if (kevent(queue, &change, 1, NULL, 0, NULL) == 0) watched++;
    else if (errno != ESRCH) return NO; /* ESRCH: it has already ended. */
  }
  while (watched > 0) {
    struct kevent event;
    if (kevent(queue, NULL, 0, &event, 1, NULL) == 1) watched--;
    else if (errno != EINTR) return NO;
  }
  close(queue);
  return YES;
}

/* Asks LaunchServices for one application and its items; its process, or -1. */
static pid_t launch(NSURL *application, NSArray<NSURL *> *items, NSDictionary *options,
                    NSString **error) {
  __block pid_t pid = -1;
  __block NSString *failure = nil;
  dispatch_semaphore_t done = dispatch_semaphore_create(0);
  _LSOpenURLsWithCompletionHandler(
      (__bridge CFArrayRef)items, (__bridge CFURLRef)application, (__bridge CFDictionaryRef)options,
      ^(const void *asn, Boolean running, CFErrorRef problem) {
        (void)running;
        if (problem) {
          failure = ((__bridge NSError *)problem).localizedDescription;
        } else if (asn) {
          ProcessSerialNumber number = {0, 0};
          _LSASNExtractHighAndLowParts(asn, &number.highLongOfPSN, &number.lowLongOfPSN);
          pid_t found = -1;
#pragma clang diagnostic push
#pragma clang diagnostic ignored "-Wdeprecated-declarations"
          /* What /usr/bin/open asks for -W. */
          if (GetProcessPID(&number, &found) == noErr) pid = found;
#pragma clang diagnostic pop
        }
        dispatch_semaphore_signal(done);
      });
  if (dispatch_semaphore_wait(done, dispatch_time(DISPATCH_TIME_NOW, 60 * NSEC_PER_SEC)) != 0) {
    failure = @"the application did not answer";
  }
  *error = failure;
  return pid;
}

int main(int argc, char **argv) {
  unsilence();
  /*
   * The person asked to see it: the real open, with their other words. Only as
   * the first word, where no option can be taking it as its value.
   */
  if (argc > 1 && strcmp(argv[1], "--show") == 0) {
    unsetenv(CREW_LAUNCH);
    memmove(&argv[1], &argv[2], (size_t)(argc - 1) * sizeof *argv);
    return realOpen(argv);
  }

  @autoreleasepool {
    Flags flags = {0};
    NSMutableArray<NSString *> *items = [NSMutableArray new];
    NSMutableArray<NSString *> *addresses = [NSMutableArray new];
    NSMutableArray<NSString *> *arguments = [NSMutableArray new];
    NSMutableDictionary<NSString *, NSString *> *environment = [NSMutableDictionary new];
    NSMutableDictionary *options = [NSMutableDictionary new];
    NSURL *application = nil;

    for (char **entry = environ; *entry; entry++) {
      NSString *pair = [NSString stringWithUTF8String:*entry];
      NSRange equals = [pair rangeOfString:@"="];
      if (pair && equals.location != NSNotFound)
        environment[[pair substringToIndex:equals.location]] =
            [pair substringFromIndex:equals.location + 1];
    }

    for (int i = 1; i < argc; i++) {
      NSString *word = @(argv[i]);
      NSString * (^value)(void) = ^NSString * { return i + 1 < argc ? @(argv[i + 1]) : nil; };
      if ([word isEqualToString:@"--args"]) {
        for (i++; i < argc; i++) [arguments addObject:@(argv[i])];
        break;
      }
      if ([word isEqualToString:@"--show"]) return fail(@"put --show first: open --show …");
      if ([word hasPrefix:@"--"] && word.length > 2) {
        NSString *next = value();
        if (!next) return fail([NSString stringWithFormat:@"%@ needs a value", word]);
        i++;
        if ([word isEqualToString:@"--env"]) {
          NSRange equals = [next rangeOfString:@"="];
          if (equals.location == NSNotFound) {
            const char *own = getenv(next.UTF8String);
            environment[next] = own ? @(own) : @"";
          } else {
            environment[[next substringToIndex:equals.location]] =
                [next substringFromIndex:equals.location + 1];
          }
        } else if ([word isEqualToString:@"--stdin"]) {
          options[(__bridge id)_kLSOpenOptionLaunchStdInPathKey] = [NSURL fileURLWithPath:absolute(next)];
        } else if ([word isEqualToString:@"--stdout"]) {
          options[(__bridge id)_kLSOpenOptionLaunchStdOutPathKey] = outputFile(next);
        } else if ([word isEqualToString:@"--stderr"]) {
          options[(__bridge id)_kLSOpenOptionLaunchStdErrPathKey] = outputFile(next);
        } else if ([word isEqualToString:@"--arch"]) {
          cpu_type_t type;
          cpu_subtype_t subtype = CPU_SUBTYPE_ANY;
          if ([next isEqualToString:@"arm64"]) type = CPU_TYPE_ARM64;
          else if ([next isEqualToString:@"arm64e"]) type = CPU_TYPE_ARM64, subtype = CPU_SUBTYPE_ARM64E;
          else if ([next isEqualToString:@"x86_64"]) type = CPU_TYPE_X86_64;
          else return fail([NSString stringWithFormat:@"unsupported architecture %@", next]);
          options[(__bridge id)_kLSOpenOptionArchitectureKey] = @(type);
          if (subtype != CPU_SUBTYPE_ANY)
            options[(__bridge id)_kLSOpenOptionArchitectureSubtypeKey] = @(subtype);
        } else {
          return fail([NSString stringWithFormat:@"unrecognized option %@", word]);
        }
        continue;
      }
      if (word.length < 2 || ![word hasPrefix:@"-"]) {
        [items addObject:word];
        continue;
      }
      /* Single letters, together or apart, as open reads them. */
      for (NSUInteger at = 1; at < word.length; at++) {
        unichar flag = [word characterAtIndex:at];
        switch (flag) {
          case 'W': flags.wait = YES; break;
          case 'F': flags.fresh = YES; break;
          case 'n': flags.newInstance = YES; break;
          case 'j': flags.hidden = YES; break;
          case 'g': break; /* Nothing here comes forward. */
          case 'f': flags.fromStdin = YES; break;
          case 'e': application = applicationWithIdentifier(@"com.apple.TextEdit"); break;
          case 't':
            application = [NSWorkspace.sharedWorkspace URLForApplicationToOpenContentType:UTTypePlainText];
            break;
          case 'R': {
            /* Finder is already there; only keep it behind. */
            char **words = calloc((size_t)argc + 2, sizeof *words);
            words[1] = "-g";
            memcpy(&words[2], &argv[1], (size_t)argc * sizeof *words);
            return realOpen(words);
          }
          case 'a':
          case 'b':
          case 'u': {
            /* The value is the rest of this word, or the next one. */
            NSString *given = at + 1 < word.length ? [word substringFromIndex:at + 1] : value();
            if (!given) return fail([NSString stringWithFormat:@"-%C needs a value", flag]);
            if (at + 1 >= word.length) i++;
            at = word.length;
            if (flag == 'u') {
              [addresses addObject:given];
            } else {
              application = flag == 'a' ? applicationNamed(given) : applicationWithIdentifier(given);
              if (!application)
                return fail([NSString stringWithFormat:@"unable to find application %@", given]);
            }
            break;
          }
          default:
            return fail([NSString stringWithFormat:@"-%C does not open silently; use --show", flag]);
        }
      }
    }

    NSMutableArray<NSURL *> *urls = [NSMutableArray new];
    for (NSString *item in items) {
      if ([NSFileManager.defaultManager fileExistsAtPath:item]) {
        [urls addObject:[NSURL fileURLWithPath:item]];
        continue;
      }
      NSURL *url = [NSURL URLWithString:item];
      if (!url.scheme)
        return fail([NSString stringWithFormat:@"the file %@ does not exist", absolute(item)]);
      [urls addObject:url];
    }
    for (NSString *address in addresses) {
      NSURL *url = [NSURL URLWithString:address];
      if (!url) return fail([NSString stringWithFormat:@"not a URL: %@", address]);
      [urls addObject:url];
    }

    if (flags.fromStdin) {
      NSString *path = [NSTemporaryDirectory()
          stringByAppendingPathComponent:[NSString stringWithFormat:@"open_%d.txt", getpid()]];
      NSData *input = [NSFileHandle.fileHandleWithStandardInput readDataToEndOfFile];
      if (![input writeToFile:path atomically:YES]) return fail(@"could not keep standard input");
      [urls addObject:[NSURL fileURLWithPath:path]];
      if (!application)
        application = [NSWorkspace.sharedWorkspace URLForApplicationToOpenContentType:UTTypePlainText];
    }

    /* A single .app named as an item is the application to open. */
    if (!application && urls.count == 1 && urls[0].isFileURL && isAppBundle(urls[0])) {
      application = urls[0];
      [urls removeAllObjects];
    }
    if (!application && urls.count == 0) {
      fputs("Usage: open [--show] [-e] [-t] [-f] [-W] [-F] [-n] [-g] [-j] [-R] [-u URL] "
            "[-a application] [-b bundle identifier] [--env VAR] [--stdin PATH] "
            "[--stdout PATH] [--stderr PATH] [--arch ARCH] [items] [--args arguments]\n",
            stderr);
      return 1;
    }

    /* A saved window is not restored: the documented default, read from the app's words. */
    if (flags.fresh) [arguments addObjectsFromArray:@[ @"-ApplePersistenceIgnoreState", @"YES" ]];
    for (size_t i = 0; i < sizeof SILENT / sizeof *SILENT; i++)
      [environment removeObjectForKey:@(SILENT[i])];

    options[(__bridge id)_kLSOpenOptionUIElementLaunchKey] = @YES;
    options[(__bridge id)_kLSOpenOptionActivateKey] = @NO;
    options[(__bridge id)_kLSOpenOptionHideKey] = @(flags.hidden);
    options[(__bridge id)_kLSOpenOptionPreferRunningInstanceKey] = @(!flags.newInstance);
    options[(__bridge id)_kLSOpenOptionArgumentsKey] = arguments;
    options[(__bridge id)_kLSOpenOptionEnvironmentVariablesKey] = environment;

    /* Items with no named application go to each one's own default. */
    NSMutableArray<NSURL *> *applications = [NSMutableArray new];
    NSMutableArray<NSMutableArray<NSURL *> *> *groups = [NSMutableArray new];
    if (application) {
      [applications addObject:application];
      [groups addObject:urls];
    } else {
      for (NSURL *url in urls) {
        NSURL *own = [NSWorkspace.sharedWorkspace URLForApplicationToOpenURL:url];
        if (!own)
          return fail([NSString stringWithFormat:@"no application opens %@", url.absoluteString]);
        NSUInteger at = [applications indexOfObject:own];
        if (at == NSNotFound) {
          [applications addObject:own];
          [groups addObject:[NSMutableArray new]];
          at = applications.count - 1;
        }
        [groups[at] addObject:url];
      }
    }

    NSMutableArray<NSNumber *> *pids = [NSMutableArray new];
    for (NSUInteger at = 0; at < applications.count; at++) {
      NSString *error = nil;
      pid_t pid = launch(applications[at], groups[at], options, &error);
      if (error) return fail(error);
      if (pid > 0) [pids addObject:@(pid)];
    }
    if (flags.wait && (pids.count < applications.count || !waitForExit(pids)))
      return fail(@"opened, but -W cannot wait for it to end");
    return 0;
  }
}
