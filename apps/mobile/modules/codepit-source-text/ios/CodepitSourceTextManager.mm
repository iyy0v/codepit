#import <React/RCTUIManager.h>
#import <React/RCTViewManager.h>

@interface CodepitSourceTextManager : RCTViewManager
@end

@implementation CodepitSourceTextManager

RCT_EXPORT_MODULE(CodepitSourceText)

- (UIView *)view {
  return [[UIView alloc] init];
}

@end

@interface CodepitSourceTextRunManager : RCTViewManager
@end

@implementation CodepitSourceTextRunManager

RCT_EXPORT_MODULE(CodepitSourceTextRun)

- (UIView *)view {
  return nil;
}

@end
