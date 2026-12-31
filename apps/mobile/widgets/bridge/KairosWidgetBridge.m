#import <React/RCTBridgeModule.h>

@interface RCT_EXTERN_MODULE(KairosWidgetBridge, NSObject)

RCT_EXTERN_METHOD(writeSnapshot:(NSString *)snapshotJSON
                  resolver:(RCTPromiseResolveBlock)resolve
                  rejecter:(RCTPromiseRejectBlock)reject)

RCT_EXTERN_METHOD(clearSnapshot:(RCTPromiseResolveBlock)resolve
                  rejecter:(RCTPromiseRejectBlock)reject)

RCT_EXTERN_METHOD(hasSnapshot:(RCTPromiseResolveBlock)resolve
                  rejecter:(RCTPromiseRejectBlock)reject)

@end
