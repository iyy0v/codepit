Pod::Spec.new do |s|
  s.name = 'CodepitVoiceTranscription'
  s.version = '1.0.0'
  s.summary = 'Local recording conversion for Codepit dictation.'
  s.author = 'Codepit Tools'
  s.homepage = 'https://codepit.invalid'
  s.platform = :ios, '18.0'
  s.source = { :path => '.' }
  s.static_framework = true
  s.dependency 'ExpoModulesCore'
  s.source_files = '*.swift'
  s.frameworks = 'AudioToolbox'
end
