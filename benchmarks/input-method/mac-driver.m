#import <AppKit/AppKit.h>

// Linked only into the input-method test copies. Every event targets an NSWindow
// in the current application. The performance binaries never load this driver.
static NSString *diagnostics;
static NSString *originalSource;
static NSTextInputContext *context;

static void record(NSString *message) {
    if (!diagnostics) return;
    NSFileHandle *file = [NSFileHandle fileHandleForWritingAtPath:diagnostics];
    [file seekToEndOfFile];
    [file writeData:[[message stringByAppendingString:@"\n"] dataUsingEncoding:NSUTF8StringEncoding]];
    [file closeFile];
}

static void restoreSource(void) {
    if (context && originalSource && ![context.selectedKeyboardInputSource isEqualToString:originalSource]) {
        context.selectedKeyboardInputSource = originalSource;
        record([@"restored=" stringByAppendingString:context.selectedKeyboardInputSource ?: @"unknown"]);
    }
}

static void key(NSWindow *window, unsigned short code) {
    for (NSNumber *type in @[@(NSEventTypeKeyDown), @(NSEventTypeKeyUp)]) {
        CGEventRef physical = CGEventCreateKeyboardEvent(NULL, (CGKeyCode)code, type.unsignedIntegerValue == NSEventTypeKeyDown);
        NSEvent *inputEvent = [NSEvent eventWithCGEvent:physical];
        if (type.unsignedIntegerValue == NSEventTypeKeyDown)
            record([NSString stringWithFormat:@"key=%hu source=%@", code, context.selectedKeyboardInputSource]);
        [window sendEvent:inputEvent];
        CFRelease(physical);
    }
}

static NSTextInputContext *textContext(NSWindow *window) {
    NSResponder *responder = window.firstResponder;
    NSTextInputContext *candidate = [responder respondsToSelector:@selector(inputContext)] ? [(NSView *)responder inputContext] : nil;
    if (!candidate.selectedKeyboardInputSource) candidate = [NSTextInputContext currentInputContext];
    return candidate;
}

static void exercise(NSWindow *window) {
    NSResponder *responder = window.firstResponder;
    context = textContext(window);
    originalSource = [context.selectedKeyboardInputSource copy];
    NSString *korean = @"com.apple.inputmethod.Korean.2SetKorean";
    record([NSString stringWithFormat:@"responder=%@ original=%@ active=%d key=%d", responder.className, originalSource, NSApp.isActive, window.isKeyWindow]);
    if (!originalSource || ![context.keyboardInputSources containsObject:korean]) {
        record(@"Korean input context unavailable");
        return;
    }
    context.selectedKeyboardInputSource = korean;
    record([@"selected=" stringByAppendingString:context.selectedKeyboardInputSource ?: @"unknown"]);
    if (![context.selectedKeyboardInputSource isEqualToString:korean]) { restoreSource(); return; }
    [[NSNotificationCenter defaultCenter] addObserverForName:NSApplicationWillTerminateNotification object:nil queue:nil
        usingBlock:^(NSNotification *unused) { restoreSource(); }];
    // Two-set keystrokes for 확인한글자, a space to commit, and two deletions.
    NSArray<NSNumber *> *codes = @[@5,@4,@40,@15,@2,@37,@1,@5,@40,@1,@15,@46,@3,@13,@40,@49,@51,@51];
    __block NSUInteger index = 0;
    [NSTimer scheduledTimerWithTimeInterval:0.12 repeats:YES block:^(NSTimer *timer) {
        if (window != NSApp.keyWindow || !window.isVisible) { [timer invalidate]; restoreSource(); record(@"window lost focus"); return; }
        if (index < codes.count) {
            key(window, codes[index].unsignedShortValue);
            index++;
            return;
        }
        [timer invalidate];
        restoreSource();
        // Commit the emoji through the same native text client, without accessing the user's clipboard.
        id client = window.firstResponder;
        if ([client respondsToSelector:@selector(insertText:replacementRange:)]) {
            [client insertText:@"🙂" replacementRange:NSMakeRange(NSNotFound, 0)];
            record(@"emoji committed through native text client");
        } else {
            record(@"native text client could not commit the emoji");
        }
    }];
}

void PassportStartImeTest(void) {
    dispatch_async(dispatch_get_main_queue(), ^{
        NSDictionary *env = NSProcessInfo.processInfo.environment;
        diagnostics = [env[@"PASSPORT_IME_NATIVE_LOG"] copy];
        NSString *events = env[@"PASSPORT_LAB_LOG"];
        NSString *ready = [env[@"PASSPORT_IME_CONTROL"] isEqualToString:@"1"]
            ? @"\"event\":\"control-ready\"" : @"\"event\":\"ime-ready\"";
        if (!diagnostics || !events) return;
        [[NSString stringWithFormat:@"%d", NSProcessInfo.processInfo.processIdentifier]
            writeToFile:env[@"PASSPORT_IME_PID"] atomically:YES encoding:NSUTF8StringEncoding error:nil];
        [[NSFileManager defaultManager] createFileAtPath:diagnostics contents:nil attributes:nil];
        __block NSUInteger readyChecks = 0;
        [NSTimer scheduledTimerWithTimeInterval:0.15 repeats:YES block:^(NSTimer *timer) {
            NSString *log = [NSString stringWithContentsOfFile:events encoding:NSUTF8StringEncoding error:nil];
            if (![log containsString:ready]) return;
            NSWindow *window = NSApp.keyWindow ?: NSApp.mainWindow;
            if (!window || ++readyChecks < 4) return;
            if (!textContext(window).selectedKeyboardInputSource && readyChecks < 36) return;
            [timer invalidate];
            exercise(window);
            [NSTimer scheduledTimerWithTimeInterval:8 repeats:NO block:^(NSTimer *unused) {
                restoreSource();
                [NSApp terminate:nil];
            }];
        }];
    });
}
