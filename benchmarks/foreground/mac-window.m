#import <AppKit/AppKit.h>
#import <CoreGraphics/CoreGraphics.h>
#import <signal.h>

// Observe only the three benchmark executables. Never re-activate a window
// after a person switches away. Ask for initial focus only on an idle desktop.
int main(int argc, const char **argv) {
    if (argc != 4) return 2;
    @autoreleasepool {
        NSString *prefix = [NSString stringWithUTF8String:argv[1]];
        NSString *logPath = [NSString stringWithUTF8String:argv[2]];
        NSString *stopPath = [NSString stringWithUTF8String:argv[3]];
        if (![[NSFileManager defaultManager] fileExistsAtPath:logPath])
            [[NSFileManager defaultManager] createFileAtPath:logPath contents:nil attributes:nil];
        NSFileHandle *output = [NSFileHandle fileHandleForWritingAtPath:logPath];
        [output seekToEndOfFile];
        NSMutableDictionary<NSNumber *, NSNumber *> *last = [NSMutableDictionary new];
        NSMutableSet *requested = [NSMutableSet new];
        NSSet *allowed = [NSSet setWithArray:@[@"io.passport.lab.electron", @"io.passport.lab.wails", @"io.passport.lab.tauri"]];
        [NSTimer scheduledTimerWithTimeInterval:0.3 repeats:YES block:^(NSTimer *timer) {
            if ([[NSFileManager defaultManager] fileExistsAtPath:stopPath]) exit(0);
            NSWorkspace *ws = NSWorkspace.sharedWorkspace;
            NSMutableSet *live = [NSMutableSet new];
            for (NSRunningApplication *app in ws.runningApplications) {
                if (![allowed containsObject:app.bundleIdentifier] || ![app.executableURL.path hasPrefix:prefix]) continue;
                NSNumber *pid = @(app.processIdentifier);
                [live addObject:pid];
                BOOL front = ws.frontmostApplication.processIdentifier == app.processIdentifier;
                NSNumber *previous = last[pid];
                double idle = CGEventSourceSecondsSinceLastEventType(kCGEventSourceStateCombinedSessionState, kCGAnyInputEventType);
                BOOL attempted = !front && ![requested containsObject:pid] && app.launchDate &&
                    -[app.launchDate timeIntervalSinceNow] < 5.0 && idle >= 180 && app.finishedLaunching;
                if (previous && previous.boolValue == front && !attempted) continue;
                if (attempted || front) [requested addObject:pid];
                BOOL accepted = attempted && [app activateWithOptions:NSApplicationActivateAllWindows];
                NSDictionary *row = @{@"at":@((long long)(1000 * NSDate.date.timeIntervalSince1970)),
                    @"pid":pid, @"app":app.bundleIdentifier, @"front":@(front), @"idleSeconds":@(idle),
                    @"requestedFocus":@(attempted), @"activationAccepted":@(accepted)};
                NSData *data = [NSJSONSerialization dataWithJSONObject:row options:0 error:nil];
                [output writeData:data];
                [output writeData:[@"\n" dataUsingEncoding:NSUTF8StringEncoding]];
                last[pid] = @(front);
            }
            for (NSNumber *pid in last.allKeys) if (![live containsObject:pid]) {
                [last removeObjectForKey:pid];
                [requested removeObject:pid];
            }
        }];
        [NSRunLoop.currentRunLoop run];
    }
    return 0;
}
