#import <Foundation/Foundation.h>
#import <LocalAuthentication/LocalAuthentication.h>
#import <dispatch/dispatch.h>
#include <string>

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
