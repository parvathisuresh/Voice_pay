import 'package:material_ui/material_ui.dart';
import 'package:flutter/services.dart';
import 'voice_service.dart';
import 'home_screen.dart';

class LoginScreen extends StatefulWidget {
  const LoginScreen({super.key});

  @override
  State<LoginScreen> createState() => _LoginScreenState();
}

class _LoginScreenState extends State<LoginScreen> {
  final VoiceService _voiceService = VoiceService();

  final TextEditingController _mobileController =
      TextEditingController();

  final TextEditingController _pinController =
      TextEditingController();

  final String loginInstructions =
      'You are on the VoicePay login page. '
      'Enter your registered mobile number and four digit PIN. '
      'You can say Enter Mobile to enter your mobile number, '
      'Repeat to hear the instructions again, '
      'Help for available commands, or Go Back to return. '
      'Enter your PIN using the keypad.';

  @override
  void initState() {
    super.initState();
    startLoginInteraction();
  }

  Future<void> startLoginInteraction() async {
    bool available = await _voiceService.initialize();

    if (!mounted) return;

    await _voiceService.speak(loginInstructions);

    if (available && mounted) {
      listenForLoginCommand();
    }
  }

  void listenForLoginCommand() {
    _voiceService.listen((command) {
      if (!mounted) return;

      handleLoginCommand(command.toLowerCase().trim());
    });
  }

  Future<void> handleLoginCommand(String command) async {
    if (command.contains('enter mobile') ||
        command.contains('mobile number')) {
      await enterMobileNumber();
    } else if (command.contains('repeat')) {
      await _voiceService.speak(loginInstructions);
      listenForLoginCommand();
    } else if (command.contains('help')) {
      await _voiceService.speak(
        'You can say Enter Mobile to enter your mobile number. '
        'Use the keypad to enter your PIN. '
        'Say Go Back to return to the welcome page.',
      );
      listenForLoginCommand();
    } else if (command.contains('go back') ||
        command == 'back' ||
        command.contains('cancel')) {
      await _voiceService.speak(
        'Returning to the welcome page.',
      );

      await _voiceService.stop();

      if (mounted) {
        Navigator.pop(context);
      }
    } else {
      await _voiceService.speak(
        'Sorry, I did not understand. '
        'Say Enter Mobile, Repeat, Help or Go Back.',
      );
      listenForLoginCommand();
    }
  }

  Future<void> enterMobileNumber() async {
    await _voiceService.speak(
      'Please say your registered ten digit mobile number.',
    );

    _voiceService.listen((recognizedText) {
      if (!mounted) return;

      String number = recognizedText.replaceAll(
        RegExp(r'[^0-9]'),
        '',
      );

      if (number.length == 10) {
        setState(() {
          _mobileController.text = number;
        });

        _voiceService.speak(
          'Your mobile number has been entered. '
          'Please check it and correct it if necessary.',
        ).then((_) {
          if (mounted) {
            listenForLoginCommand();
          }
        });
      } else {
        _voiceService.speak(
          'I could not recognize a valid ten digit mobile number. '
          'Please try again.',
        ).then((_) {
          if (mounted) {
            enterMobileNumber();
          }
        });
      }
    });
  }

  Future<void> login() async {
    String mobile = _mobileController.text.trim();
    String pin = _pinController.text.trim();

    if (mobile.length != 10) {
      ScaffoldMessenger.of(context).showSnackBar(
        const SnackBar(
          content: Text('Please enter a valid 10-digit mobile number.'),
        ),
      );
      return;
    }

    if (pin.length != 4) {
      ScaffoldMessenger.of(context).showSnackBar(
        const SnackBar(
          content: Text('Please enter your 4-digit PIN.'),
        ),
      );
      return;
    }

    await _voiceService.stop();

    if (!mounted) return;

    Navigator.pushReplacement(
      context,
      MaterialPageRoute(
        builder: (context) => const HomeScreen(),
      ),
    );
  }

  InputDecoration inputDecoration(
    String label,
    IconData icon,
  ) {
    return InputDecoration(
      labelText: label,
      prefixIcon: Icon(icon, color: const Color(0xFF00695C)),
      border: OutlineInputBorder(
        borderRadius: BorderRadius.circular(12),
      ),
      focusedBorder: OutlineInputBorder(
        borderRadius: BorderRadius.circular(12),
        borderSide: const BorderSide(
          color: Color(0xFF00695C),
          width: 2,
        ),
      ),
    );
  }

  @override
  void dispose() {
    _voiceService.stop();
    _mobileController.dispose();
    _pinController.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      backgroundColor: Colors.white,
      appBar: AppBar(
        backgroundColor: const Color(0xFF00695C),
        foregroundColor: Colors.white,
        title: const Text('Login'),
      ),
      body: SafeArea(
        child: SingleChildScrollView(
          padding: const EdgeInsets.all(24),
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.center,
            children: [
              const SizedBox(height: 25),

              const CircleAvatar(
                radius: 45,
                backgroundColor: Color(0xFFE0F2F1),
                child: Icon(
                  Icons.lock_outline,
                  size: 45,
                  color: Color(0xFF00695C),
                ),
              ),

              const SizedBox(height: 20),

              const Text(
                'Welcome Back!',
                style: TextStyle(
                  fontSize: 28,
                  fontWeight: FontWeight.bold,
                  color: Color(0xFF00695C),
                ),
              ),

              const SizedBox(height: 10),

              const Text(
                'Login to access your VoicePay wallet.',
                textAlign: TextAlign.center,
                style: TextStyle(
                  fontSize: 16,
                  color: Colors.black54,
                ),
              ),

              const SizedBox(height: 40),

              TextField(
                controller: _mobileController,
                keyboardType: TextInputType.phone,
                maxLength: 10,
                inputFormatters: [
                  FilteringTextInputFormatter.digitsOnly,
                ],
                decoration: inputDecoration(
                  'Registered Mobile Number',
                  Icons.phone_android,
                ),
              ),

              const SizedBox(height: 20),

              TextField(
                controller: _pinController,
                keyboardType: TextInputType.number,
                obscureText: true,
                maxLength: 4,
                inputFormatters: [
                  FilteringTextInputFormatter.digitsOnly,
                ],
                decoration: inputDecoration(
                  'Enter 4-digit PIN',
                  Icons.lock,
                ),
              ),

              const SizedBox(height: 25),

              SizedBox(
                width: double.infinity,
                height: 55,
                child: ElevatedButton(
                  onPressed: login,
                  style: ElevatedButton.styleFrom(
                    backgroundColor: const Color(0xFF00695C),
                    foregroundColor: Colors.white,
                    shape: RoundedRectangleBorder(
                      borderRadius: BorderRadius.circular(12),
                    ),
                  ),
                  child: const Text(
                    'LOGIN',
                    style: TextStyle(
                      fontSize: 18,
                      fontWeight: FontWeight.bold,
                    ),
                  ),
                ),
              ),

              const SizedBox(height: 20),

              const Text(
                'Voice commands: Repeat • Help • Go Back',
                textAlign: TextAlign.center,
                style: TextStyle(
                  fontSize: 14,
                  color: Colors.black54,
                ),
              ),
            ],
          ),
        ),
      ),
    );
  }
}