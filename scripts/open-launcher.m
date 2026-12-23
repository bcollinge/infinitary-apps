/*
 * The `open` on a crewmate's search path on a Mac (docs/silent-launches.md):
 * the same things opened as UI elements, which have no Dock icon, and not
 * brought forward. The launch option and the call are private to
 * LaunchServices; /usr/bin/open makes the same call with the other options.
 *
 * It takes only the flags crewmates have used to start something, and refuses
 * any other; it never hands one on to a visible launch.
 *
 * The two macOS variables are unset before the first LaunchServices call: with
 * them, this process never checks in and its request times out.
 */
#import <Cocoa/Cocoa.h>
#include <unistd.h>

extern char **environ;

extern const CFStringRef _kLSOpenOptionUIElementLaunchKey;
extern const CFStringRef _kLSOpenOptionActivateKey;
extern const CFStringRef _kLSOpenOptionHideKey;
extern const CFStringRef _kLSOpenOptionPreferRunningInstanceKey;
extern const CFStringRef _kLSOpenOptionEnvironmentVariablesKey;
extern void _LSOpenURLsWithCompletionHandler(CFArrayRef urls, CFURLRef application,
                                             CFDictionaryRef options,
                                             void (^done)(const void *asn, Boolean running,
                                                          CFErrorRef error));

static const char *const SILENT[] = {"__LSDONTCONNECTTOLAUNCHSERVICESD", "LSDONOTABORTIFNOASN"};

/* Tells an app a crew session opened that it was one; --show takes it off. */
static const char *const CREW_LAUNCH = "INFINITARY_CREW_LAUNCH";

static void unsilence(void) {
  for (size_t i = 0; i < sizeof SILENT / sizeof *SILENT; i++) unsetenv(SILENT[i]);
}

/* What --show hands to the real open: no mark, and not this open on the search path. */
static void unmark(void) {
  const char *own = getenv(CREW_LAUNCH), *path = getenv("PATH");
  if (own && path) {
    @autoreleasepool {
      NSMutableArray *kept = [[@(path) componentsSeparatedByString:@":"] mutableCopy];
      [kept removeObject:@(own)];
      setenv("PATH", [kept componentsJoinedByString:@":"].UTF8String, 1);
    }
  }
  unsetenv(CREW_LAUNCH);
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

static int isAppBundle(NSURL *url) {
  NSNumber *application = nil;
  [url getResourceValue:&application forKey:NSURLIsApplicationKey error:NULL];
  return application.boolValue;
}

static int unsupported(NSString *flag) {
  return fail([NSString
      stringWithFormat:@"%@ is not supported here; run open without it, or run the program inside "
                       @"the app (Name.app/Contents/MacOS), which stays out of the Dock",
                       flag]);
}

/* Asks LaunchServices for one application and its items; why it could not, or nil. */
static NSString *launch(NSURL *application, NSArray<NSURL *> *items, NSDictionary *options) {
  __block NSString *failure = nil;
  dispatch_semaphore_t done = dispatch_semaphore_create(0);
  _LSOpenURLsWithCompletionHandler(
      (__bridge CFArrayRef)items, (__bridge CFURLRef)application, (__bridge CFDictionaryRef)options,
      ^(const void *asn, Boolean running, CFErrorRef problem) {
        (void)asn;
        (void)running;
        if (problem) failure = ((__bridge NSError *)problem).localizedDescription;
        dispatch_semaphore_signal(done);
      });
  if (dispatch_semaphore_wait(done, dispatch_time(DISPATCH_TIME_NOW, 60 * NSEC_PER_SEC)) != 0) {
    return @"the application did not answer";
  }
  return failure;
}

int main(int argc, char **argv) {
  unsilence();
  /*
   * The person asked to see it: the real open, with their other words. Only as
   * the first word, where no option can be taking it as its value.
   */
  if (argc > 1 && strcmp(argv[1], "--show") == 0) {
    unmark();
    memmove(&argv[1], &argv[2], (size_t)(argc - 1) * sizeof *argv);
    return realOpen(argv);
  }

  @autoreleasepool {
    BOOL hidden = NO;
    NSMutableArray<NSString *> *items = [NSMutableArray new];
    NSURL *application = nil;

    for (int i = 1; i < argc; i++) {
      NSString *word = @(argv[i]);
      if (word.length < 2 || ![word hasPrefix:@"-"]) {
        [items addObject:word];
        continue;
      }
      if ([word isEqualToString:@"--show"]) return fail(@"put --show first: open --show …");
      if ([word hasPrefix:@"--"]) return unsupported(word);
      /* Single letters, together or apart, as open reads them. */
      for (NSUInteger at = 1; at < word.length; at++) {
        unichar flag = [word characterAtIndex:at];
        if (flag == 'g') continue; /* Nothing here comes forward. */
        if (flag == 'j') {
          hidden = YES;
          continue;
        }
        if (flag != 'a') return unsupported([NSString stringWithFormat:@"-%C", flag]);
        /* The name is the rest of this word, or the next one. */
        NSString *name = at + 1 < word.length ? [word substringFromIndex:at + 1]
                         : i + 1 < argc       ? @(argv[++i])
                                              : nil;
        if (!name) return fail(@"-a needs a value");
        application = applicationNamed(name);
        if (!application)
          return fail([NSString stringWithFormat:@"unable to find application %@", name]);
        break;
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
        return fail([NSString stringWithFormat:@"the file %@ does not exist",
                                              [NSURL fileURLWithPath:item].path]);
      [urls addObject:url];
    }

    /* A single .app named as an item is the application to open. */
    if (!application && urls.count == 1 && urls[0].isFileURL && isAppBundle(urls[0])) {
      application = urls[0];
      [urls removeAllObjects];
    }
    if (!application && urls.count == 0) {
      fputs("Usage: open [--show] [-g] [-j] [-a application] [items]\n", stderr);
      return 1;
    }

    NSMutableDictionary<NSString *, NSString *> *environment = [NSMutableDictionary new];
    for (char **entry = environ; *entry; entry++) {
      NSString *pair = [NSString stringWithUTF8String:*entry];
      NSRange equals = [pair rangeOfString:@"="];
      if (pair && equals.location != NSNotFound)
        environment[[pair substringToIndex:equals.location]] =
            [pair substringFromIndex:equals.location + 1];
    }
    NSDictionary *options = @{
      (__bridge id)_kLSOpenOptionUIElementLaunchKey : @YES,
      (__bridge id)_kLSOpenOptionActivateKey : @NO,
      (__bridge id)_kLSOpenOptionHideKey : @(hidden),
      (__bridge id)_kLSOpenOptionPreferRunningInstanceKey : @YES,
      (__bridge id)_kLSOpenOptionEnvironmentVariablesKey : environment,
    };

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

    for (NSUInteger at = 0; at < applications.count; at++) {
      NSString *error = launch(applications[at], groups[at], options);
      if (error) return fail(error);
    }
    return 0;
  }
}
