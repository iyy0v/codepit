#pragma once

#include "HybridCodepitHighlightsSpec.hpp"

namespace margelo::nitro::codepithighlights {

class HybridCodepitHighlights : public HybridCodepitHighlightsSpec {
public:
  HybridCodepitHighlights() : HybridObject(TAG) {}

  std::optional<std::shared_ptr<ArrayBuffer>> tokenize(SourceText source,
                                                       double language) override;
};

} // namespace margelo::nitro::codepithighlights
