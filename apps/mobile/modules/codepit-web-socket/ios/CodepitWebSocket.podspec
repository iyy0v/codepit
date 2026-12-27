Pod::Spec.new do |s|
  s.name = 'CodepitWebSocket'
  s.version = '1.0.0'
  s.summary = 'WebSocket client with permessage-deflate for Codepit mobile.'
  s.description = 'React Native ships SocketRocket on iOS, which never negotiates compression. This module dials the Codepit server through URLSessionWebSocketTask, which offers permessage-deflate on its own.'
  s.author = 'Codepit Tools'
  s.homepage = 'https://codepit.invalid'
  s.platform = :ios, '18.0'
  s.source = { :path => '.' }
  s.static_framework = true
  s.dependency 'ExpoModulesCore'
  s.source_files = '*.swift'
end
