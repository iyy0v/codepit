#pragma once

#include "CodepitSourceTextRunShadowNode.h"

#include <react/renderer/componentregistry/ComponentDescriptorProviderRegistry.h>
#include <react/renderer/core/ConcreteComponentDescriptor.h>

namespace facebook::react {
using CodepitSourceTextRunComponentDescriptor =
    ConcreteComponentDescriptor<CodepitSourceTextRunShadowNode>;

void CodepitSourceTextRunSpec_registerComponentDescriptorsFromCodegen(
    std::shared_ptr<const ComponentDescriptorProviderRegistry> registry);
} // namespace facebook::react
