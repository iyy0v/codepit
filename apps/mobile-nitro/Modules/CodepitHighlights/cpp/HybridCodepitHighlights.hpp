#pragma once

#include <CodepitHighlights/HybridCodepitHighlightsSpec.hpp>

namespace margelo::nitro::app::codepithighlights {

class HybridCodepitHighlights : public HybridCodepitHighlightsSpec {
public:
  HybridCodepitHighlights() = default;

  std::optional<ArrayBuffer> tokenize(const std::string& source, double language) override;
};

} // namespace margelo::nitro::app::codepithighlights
