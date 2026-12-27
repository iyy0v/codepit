#pragma once

#include "CodepitSourceTextShadowNode.h"

#include <react/renderer/componentregistry/ComponentDescriptorProviderRegistry.h>
#include <react/renderer/core/ConcreteComponentDescriptor.h>

namespace facebook::react {
using CodepitSourceTextComponentDescriptor =
    ConcreteComponentDescriptor<CodepitSourceTextShadowNode>;

void CodepitSourceTextSpec_registerComponentDescriptorsFromCodegen(
    std::shared_ptr<const ComponentDescriptorProviderRegistry> registry);
} // namespace facebook::react
