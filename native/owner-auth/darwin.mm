#import <Foundation/Foundation.h>
#import <AppKit/AppKit.h>
#import <Carbon/Carbon.h>
#import <LocalAuthentication/LocalAuthentication.h>
#import <dispatch/dispatch.h>
#include <string>

// Electron's macOS window handle is the content NSView. Restrict changes to
// the key window and restore only while the selected ABC source is unchanged.
bool passwordInput(uintptr_t owner, bool begin) {
  static uintptr_t activeOwner = 0;
  static TISInputSourceRef previous = nullptr;
  static TISInputSourceRef selected = nullptr;
  if (![NSThread isMainThread]) return false;
  if (!begin && owner != activeOwner) return false;
  bool changed = false;
  if (previous) {
    TISInputSourceRef current = TISCopyCurrentKeyboardInputSource();
    if (!begin && NSApp.active && current && CFEqual(current, selected))
      changed = TISSelectInputSource(previous) == noErr;
    if (current) CFRelease(current);
    CFRelease(previous);
    CFRelease(selected);
    previous = selected = nullptr;
    activeOwner = 0;
  }
  if (!begin || !NSApp.active || !NSApp.keyWindow ||
      (__bridge void*)NSApp.keyWindow.contentView != reinterpret_cast<void*>(owner))
    return changed;
  TISInputSourceRef current = TISCopyCurrentKeyboardInputSource();
  if (!current) return false;
  NSArray* languages = (__bridge NSArray*)TISGetInputSourceProperty(current, kTISPropertyInputSourceLanguages);
  if ([languages.firstObject isEqual:@"ko"]) {
    for (NSString* identifier in @[@"com.apple.keylayout.ABC", @"com.apple.keylayout.US"]) {
      NSDictionary* filter = @{(__bridge NSString*)kTISPropertyInputSourceID: identifier};
      NSArray* sources = CFBridgingRelease(TISCreateInputSourceList((__bridge CFDictionaryRef)filter, false));
      TISInputSourceRef candidate = (__bridge TISInputSourceRef)sources.firstObject;
      if (candidate && TISSelectInputSource(candidate) == noErr) {
        previous = current;
        selected = (TISInputSourceRef)CFRetain(candidate);
        activeOwner = owner;
        return true;
      }
    }
  }
  CFRelease(current);
  return false;
}

const char* verifyOwner(uintptr_t, const std::u16string& reason) {
  @autoreleasepool {
    LAContext* context = [[LAContext alloc] init];
    const LAPolicy policy = LAPolicyDeviceOwnerAuthentication;
    if (![context canEvaluatePolicy:policy error:nullptr]) return "unavailable";
    NSString* prompt = [[NSString alloc] initWithCharacters:
      reinterpret_cast<const unichar*>(reason.data()) length:reason.size()];
    dispatch_semaphore_t done = dispatch_semaphore_create(0);
    __block BOOL verified = NO;
    [context evaluatePolicy:policy localizedReason:prompt reply:^(BOOL success, NSError* error) {
      verified = success && !error;
      dispatch_semaphore_signal(done);
    }];
    if (dispatch_semaphore_wait(done, dispatch_time(DISPATCH_TIME_NOW, 90LL * NSEC_PER_SEC))) {
      [context invalidate];
      return "cancelled";
    }
    [context invalidate];
    return verified ? "verified" : "cancelled";
  }
}
