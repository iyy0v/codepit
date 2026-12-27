#pragma once

#include <react/renderer/components/CodepitSourceTextSpec/EventEmitters.h>
#include <react/renderer/components/CodepitSourceTextSpec/Props.h>
#include <react/renderer/components/CodepitSourceTextSpec/States.h>
#include <react/renderer/components/view/ConcreteViewShadowNode.h>

namespace facebook::react {
extern const char CodepitSourceTextRunComponentName[];

using CodepitSourceTextRunShadowNode =
    ConcreteViewShadowNode<CodepitSourceTextRunComponentName, CodepitSourceTextRunProps,
                           CodepitSourceTextRunEventEmitter, CodepitSourceTextRunState>;
} // namespace facebook::react
