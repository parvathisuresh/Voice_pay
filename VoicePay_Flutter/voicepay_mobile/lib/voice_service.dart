import 'package:flutter_tts/flutter_tts.dart';
import 'package:speech_to_text/speech_to_text.dart';

class VoiceService {
  final FlutterTts _tts = FlutterTts();
  final SpeechToText _speech = SpeechToText();

  // Initialize speech recognition
  Future<bool> initialize() async {
    await _tts.setLanguage('en-IN');
    await _tts.setSpeechRate(0.45);
    await _tts.setVolume(1.0);

    bool available = await _speech.initialize();

    return available;
  }

  // Make the app speak
  Future<void> speak(String message) async {
    await _speech.stop();
    await _tts.stop();
    await _tts.speak(message);
  }

  // Listen to the user's voice
  Future<void> listen(Function(String) onResult) async {
   if (!_speech.isAvailable) return;

    await _speech.listen(
      onResult: (result) {
        if (result.finalResult) {
          onResult(result.recognizedWords);
        }
      },
      listenOptions: SpeechListenOptions(
        listenFor: const Duration(seconds: 10),
        pauseFor: const Duration(seconds: 3),
        localeId: 'en_IN',
        partialResults: true,
      ),
   );
  }

  // Stop listening and speaking
  Future<void> stop() async {
    await _speech.stop();
    await _tts.stop();
  }
}
