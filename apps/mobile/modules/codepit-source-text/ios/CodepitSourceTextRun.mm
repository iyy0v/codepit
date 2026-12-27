#import "CodepitSourceTextRun.h"
#import <React/RCTFabricComponentsPlugins.h>
#import "CodepitSourceTextRunComponentDescriptor.h"
#import <react/renderer/components/CodepitSourceTextSpec/Props.h>
#import <react/renderer/components/CodepitSourceTextSpec/RCTComponentViewHelpers.h>

using namespace facebook::react;

@interface CodepitSourceTextRun () <RCTCodepitSourceTextRunViewProtocol>

@end

@implementation CodepitSourceTextRun {
  NSString *_text;
}

+ (ComponentDescriptorProvider)componentDescriptorProvider {
  return concreteComponentDescriptorProvider<
      CodepitSourceTextRunComponentDescriptor>();
}

- (instancetype)initWithFrame:(CGRect)frame {
  if (self = [super initWithFrame:frame]) {
    static const auto defaultProps =
        std::make_shared<const CodepitSourceTextRunProps>();
    _props = defaultProps;
  }
  return self;
}

- (void)updateProps:(Props::Shared const &)props
           oldProps:(Props::Shared const &)oldProps {
  const auto &oldViewProps =
      *std::static_pointer_cast<CodepitSourceTextRunProps const>(_props);
  const auto &newViewProps =
      *std::static_pointer_cast<CodepitSourceTextRunProps const>(props);

  if (newViewProps.text != oldViewProps.text) {
    NSString *text = [NSString stringWithUTF8String:newViewProps.text.c_str()];
    _text = text;
  }

  [super updateProps:props oldProps:oldProps];
}

+ (BOOL)shouldBeRecycled {
  return NO;
}

Class<RCTComponentViewProtocol> CodepitSourceTextRunCls(void) {
  return CodepitSourceTextRun.class;
}

@end
