import 'package:material_ui/material_ui.dart';
import 'voice_service.dart';
import 'package:flutter/services.dart';

class RegistrationScreen extends StatefulWidget {
  const RegistrationScreen({super.key});

  @override
  State<RegistrationScreen> createState() => _RegistrationScreenState();
}

class _RegistrationScreenState extends State<RegistrationScreen> {
  final VoiceService _voiceService = VoiceService();

  final _nameController = TextEditingController();
  final _mobileController = TextEditingController();
  final _pinController = TextEditingController();

  final String registrationInstructions =
      'Welcome to VoicePay registration. '
      'This page helps you create your account. '
      'You will need to provide your full name and mobile number. '
      'You must enter your PIN using the secure on-screen keypad. '
      'Say Enter Name to provide your name by voice. '
      'Say Enter Mobile Number to provide your number by voice. '
      'Say Help for instructions, Repeat to hear this message again, '
      'or Go Back to return to the welcome page.';

  @override
  void initState() {
    super.initState();
    _startRegistration();
  }

  // Start registration voice interaction
  Future<void> _startRegistration() async {
    await _voiceService.initialize();

    await _voiceService.speak(registrationInstructions);

    if (!mounted) return;

    listenForRegistrationCommand();
  }

  // Listen for voice commands
  void listenForRegistrationCommand() {
    _voiceService.listen((command) {
      handleRegistrationCommand(command);
    });
  }

  // Handle voice commands
  Future<void> handleRegistrationCommand(String command) async {
    final text = command.toLowerCase().trim();

    if (text.contains('enter name') ||
        text.contains('say my name') ||
        text.contains('full name')) {
      await listenForFullName();
    } else if (text.contains('enter mobile') ||
        text.contains('mobile number') ||
        text.contains('say my number')) {
      await listenForMobileNumber();
    } else if (text.contains('repeat')) {
      await _voiceService.speak(registrationInstructions);
      listenForRegistrationCommand();
    } else if (text.contains('help')) {
      await _voiceService.speak(
        'You are on the registration page. '
        'Say Enter Name to provide your name. '
        'Say Enter Mobile Number to provide your mobile number. '
        'Enter your four-digit PIN using the keypad. '
        'Say Repeat to hear the instructions again. '
        'Say Go Back or Cancel to leave this page.',
      );
      listenForRegistrationCommand();
    } else if (text.contains('go back') ||
        text == 'back' ||
        text.contains('cancel')) {
      await confirmLeavingRegistration();
    } else {
      await _voiceService.speak(
        'Sorry, I did not understand that command. '
        'Say Help to hear the available commands.',
      );
      listenForRegistrationCommand();
    }
  }

  // Listen for full name
  Future<void> listenForFullName() async {
    await _voiceService.speak('Please say your full name.');

    _voiceService.listen((recognizedName) async {
      final name = recognizedName.trim();

      if (name.isEmpty) {
        await _voiceService.speak(
          'I could not recognize your name. Please try again.',
        );
        await listenForFullName();
        return;
      }

      await _voiceService.speak(
        'I heard $name. Is that correct? Say Yes or No.',
      );

      listenForFullNameConfirmation(name);
    });
  }

  // Confirm recognized name
  Future<void> listenForFullNameConfirmation(String name) async {
    _voiceService.listen((answer) async {
      final response = answer.toLowerCase().trim();

      if (response.contains('yes')) {
        if (!mounted) return;

        setState(() {
          _nameController.text = name;
        });

        await _voiceService.speak(
          'Name saved. You can now enter your mobile number.',
        );

        listenForRegistrationCommand();
      } else if (response.contains('no')) {
        await listenForFullName();
      } else {
        await _voiceService.speak(
          'Please say Yes or No.',
        );

        await listenForFullNameConfirmation(name);
      }
    });
  }

  // Listen for mobile number
  Future<void> listenForMobileNumber() async {
    await _voiceService.speak(
      'Please say your ten-digit mobile number.',
    );

    _voiceService.listen((recognizedNumber) async {
      final number = recognizedNumber.replaceAll(
        RegExp(r'[^0-9]'),
        '',
      );

      if (number.length != 10) {
        await _voiceService.speak(
          'I could not recognize a valid ten-digit number. '
          'Please try again.',
        );

        await listenForMobileNumber();
        return;
      }

      if (!mounted) return;

      setState(() {
        _mobileController.text = number;
      });

      await _voiceService.speak(
        'Your mobile number has been entered. '
        'Please check it on the screen.',
      );

      listenForRegistrationCommand();
    });
  }

  // Confirm before leaving registration
  Future<void> confirmLeavingRegistration() async {
    await _voiceService.speak(
      'Are you sure you want to leave registration? '
      'Your entered details will be discarded. '
      'Say Yes to leave or No to continue registration.',
    );

    _voiceService.listen((answer) async {
      final response = answer.toLowerCase().trim();

      if (response == 'yes' || response.contains('yes')) {
        await _voiceService.stop();

        if (!mounted) return;

        Navigator.pop(context);
      } else if (response == 'no' || response.contains('no')) {
        await _voiceService.speak(
          'Okay. You can continue your registration.',
        );

        listenForRegistrationCommand();
      } else {
        await _voiceService.speak(
          'Please say Yes to leave or No to continue registration.',
        );

        await confirmLeavingRegistration();
      }
    });
  }

  // Register button
  void _register() {
    if (_nameController.text.trim().isEmpty ||
        _mobileController.text.trim().isEmpty ||
        _pinController.text.trim().isEmpty) {
      ScaffoldMessenger.of(context).showSnackBar(
        const SnackBar(
          content: Text('Please fill in all fields'),
        ),
      );
      return;
    }

    if (_mobileController.text.trim().length != 10) {
      ScaffoldMessenger.of(context).showSnackBar(
        const SnackBar(
          content: Text('Please enter a valid 10-digit mobile number'),
        ),
      );
      return;
    }

    if (_pinController.text.trim().length != 4) {
      ScaffoldMessenger.of(context).showSnackBar(
        const SnackBar(
          content: Text('PIN must contain exactly 4 digits'),
        ),
      );
      return;
    }

    ScaffoldMessenger.of(context).showSnackBar(
      const SnackBar(
        content: Text('Registration details captured!'),
      ),
    );
  }

  @override
  void dispose() {
    _voiceService.stop();

    _nameController.dispose();
    _mobileController.dispose();
    _pinController.dispose();

    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      backgroundColor: Colors.white,
      appBar: AppBar(
        title: const Text('Create Account'),
        backgroundColor: const Color(0xFF00695C),
        foregroundColor: Colors.white,
      ),
      body: SafeArea(
        child: SingleChildScrollView(
          padding: const EdgeInsets.all(24),
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              const Center(
                child: Icon(
                  Icons.person_add_alt_1,
                  size: 65,
                  color: Color(0xFF00695C),
                ),
              ),

              const SizedBox(height: 20),

              const Center(
                child: Text(
                  'Create Your VoicePay Account',
                  textAlign: TextAlign.center,
                  style: TextStyle(
                    fontSize: 23,
                    fontWeight: FontWeight.bold,
                    color: Color(0xFF00695C),
                  ),
                ),
              ),

              const SizedBox(height: 30),

              const Text('Full Name'),
              const SizedBox(height: 8),

              TextField(
                controller: _nameController,
                decoration: _inputDecoration(
                  'Enter your full name',
                  Icons.person_outline,
                ),
              ),

              const SizedBox(height: 22),

              const Text('Mobile Number'),
              const SizedBox(height: 8),

              TextField(
                controller: _mobileController,
                keyboardType: TextInputType.phone,
                decoration: _inputDecoration(
                  'Enter your mobile number',
                  Icons.phone_outlined,
                ),
              ),

              const SizedBox(height: 22),

              const Text('Create 4-Digit PIN'),
              const SizedBox(height: 8),

              TextField(
                controller: _pinController,
                keyboardType: TextInputType.number,
                obscureText: true,
                maxLength: 4,
                inputFormatters: [
                  FilteringTextInputFormatter.digitsOnly,
                ],
                decoration: _inputDecoration(
                  'Enter a 4-digit PIN',
                  Icons.lock_outline,
                ),
            ),

              const SizedBox(height: 30),

              SizedBox(
                width: double.infinity,
                height: 55,
                child: ElevatedButton(
                  onPressed: _register,
                  style: ElevatedButton.styleFrom(
                    backgroundColor: const Color(0xFF00695C),
                    foregroundColor: Colors.white,
                  ),
                  child: const Text(
                    'REGISTER',
                    style: TextStyle(
                      fontSize: 17,
                      fontWeight: FontWeight.bold,
                    ),
                  ),
                ),
              ),
            ],
          ),
        ),
      ),
    );
  }

  InputDecoration _inputDecoration(String hint, IconData icon) {
    return InputDecoration(
      hintText: hint,
      prefixIcon: Icon(
        icon,
        color: const Color(0xFF00695C),
      ),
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
}