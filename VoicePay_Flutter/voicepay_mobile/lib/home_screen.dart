import 'package:material_ui/material_ui.dart';
import 'voice_service.dart';
import 'contact_selection_screen.dart';

class HomeScreen extends StatefulWidget {
  const HomeScreen({super.key});

  @override
  State<HomeScreen> createState() => _HomeScreenState();
}

class _HomeScreenState extends State<HomeScreen> {
  Future<void> openSendMoney() async {
  await _voiceService.stop();

  if (!mounted) return;

  await Navigator.push(
    context,
    MaterialPageRoute(
      builder: (context) => const ContactSelectionScreen(),
    ),
  );

  if (mounted) {
    listenForHomeCommand();
  }
}
  final VoiceService _voiceService = VoiceService();

  final double sampleBalance = 10000.00;

  final String homeInstructions =
      'Welcome to your VoicePay home screen. '
      'You can say Send Money, Check Balance, '
      'Transaction History, Repeat, Help or Logout.';

  @override
  void initState() {
    super.initState();
    startHomeInteraction();
  }

  Future<void> startHomeInteraction() async {
    bool available = await _voiceService.initialize();

    if (!mounted) return;

    await _voiceService.speak(homeInstructions);

    if (available && mounted) {
      listenForHomeCommand();
    }
  }

  void listenForHomeCommand() {
    _voiceService.listen((command) {
      if (!mounted) return;

      handleHomeCommand(command.toLowerCase().trim());
    });
  }

  Future<void> handleHomeCommand(String command) async {
    if (command.contains('send money') ||
        command.contains('transfer money')) {
      await _voiceService.speak(
        'Send Money will be available soon.',
      );
      listenForHomeCommand();
    } else if (command.contains('check balance') ||
        command.contains('show balance')) {
      await _voiceService.speak(
        'Your current sample wallet balance is '
        'ten thousand rupees.',
      );
      listenForHomeCommand();
    } else if (command.contains('transaction history') ||
        command.contains('transactions')) {
      await _voiceService.speak(
        'Transaction History will be available soon.',
      );
      listenForHomeCommand();
    } else if (command.contains('repeat')) {
      await _voiceService.speak(homeInstructions);
      listenForHomeCommand();
    } else if (command.contains('help')) {
      await _voiceService.speak(
        'Say Send Money to make a payment. '
        'Say Check Balance to hear your wallet balance. '
        'Say Transaction History to view previous transactions. '
        'Say Logout to return to the welcome page.',
      );
      listenForHomeCommand();
    } else if (command.contains('logout')) {
      await logout();
    } else {
      await _voiceService.speak(
        'Sorry, I did not understand. '
        'Please say Send Money, Check Balance, '
        'Transaction History, Help or Logout.',
      );
      listenForHomeCommand();
    }
  }

  Future<void> logout() async {
    await _voiceService.speak(
      'You are logging out of VoicePay.',
    );

    await _voiceService.stop();

    if (mounted) {
      Navigator.popUntil(context, (route) => route.isFirst);
    }
  }

  void showComingSoon(String feature) {
    ScaffoldMessenger.of(context).showSnackBar(
      SnackBar(
        content: Text('$feature screen will be added next.'),
      ),
    );
  }

  Widget buildFeatureCard({
    required IconData icon,
    required String title,
    required String subtitle,
    required VoidCallback onTap,
  }) {
    return Card(
      elevation: 2,
      color: const Color(0xFFE0F2F1),
      shape: RoundedRectangleBorder(
        borderRadius: BorderRadius.circular(16),
      ),
      child: ListTile(
        contentPadding: const EdgeInsets.all(16),
        leading: CircleAvatar(
          radius: 27,
          backgroundColor: const Color(0xFF00695C),
          child: Icon(
            icon,
            color: Colors.white,
            size: 27,
          ),
        ),
        title: Text(
          title,
          style: const TextStyle(
            fontSize: 18,
            fontWeight: FontWeight.bold,
            color: Color(0xFF263238),
          ),
        ),
        subtitle: Padding(
          padding: const EdgeInsets.only(top: 5),
          child: Text(subtitle),
        ),
        trailing: const Icon(
          Icons.arrow_forward_ios,
          color: Color(0xFF00695C),
          size: 18,
        ),
        onTap: onTap,
      ),
    );
  }

  @override
  void dispose() {
    _voiceService.stop();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      backgroundColor: Colors.white,
      appBar: AppBar(
        backgroundColor: const Color(0xFF00695C),
        foregroundColor: Colors.white,
        title: const Text('VoicePay'),
        automaticallyImplyLeading: false,
        actions: [
          IconButton(
            tooltip: 'Logout',
            onPressed: logout,
            icon: const Icon(Icons.logout),
          ),
        ],
      ),
      body: SafeArea(
        child: SingleChildScrollView(
          padding: const EdgeInsets.all(20),
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              const SizedBox(height: 10),

              const Text(
                'Hello!',
                style: TextStyle(
                  fontSize: 28,
                  fontWeight: FontWeight.bold,
                  color: Color(0xFF00695C),
                ),
              ),

              const SizedBox(height: 5),

              const Text(
                'What would you like to do today?',
                style: TextStyle(
                  fontSize: 16,
                  color: Colors.black54,
                ),
              ),

              const SizedBox(height: 25),

              Container(
                width: double.infinity,
                padding: const EdgeInsets.all(22),
                decoration: BoxDecoration(
                  color: const Color(0xFF00695C),
                  borderRadius: BorderRadius.circular(18),
                ),
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    const Text(
                      'Wallet Balance',
                      style: TextStyle(
                        color: Colors.white70,
                        fontSize: 16,
                      ),
                    ),

                    const SizedBox(height: 12),

                    Text(
                      '₹ ${sampleBalance.toStringAsFixed(2)}',
                      style: const TextStyle(
                        color: Colors.white,
                        fontSize: 30,
                        fontWeight: FontWeight.bold,
                      ),
                    ),

                    const SizedBox(height: 8),

                    const Text(
                      'Demo wallet balance',
                      style: TextStyle(
                        color: Colors.white70,
                        fontSize: 13,
                      ),
                    ),
                  ],
                ),
              ),

              const SizedBox(height: 30),

              const Text(
                'Services',
                style: TextStyle(
                  fontSize: 21,
                  fontWeight: FontWeight.bold,
                  color: Color(0xFF263238),
                ),
              ),

              const SizedBox(height: 15),

              buildFeatureCard(
                icon: Icons.send,
                title: 'Send Money',
                subtitle: 'Transfer money to another user',
                onTap: openSendMoney,
              ),

              const SizedBox(height: 12),

              buildFeatureCard(
                icon: Icons.account_balance_wallet,
                title: 'Check Balance',
                subtitle: 'View your available wallet balance',
                onTap: () => showComingSoon('Check Balance'),
              ),

              const SizedBox(height: 12),

              buildFeatureCard(
                icon: Icons.receipt_long,
                title: 'Transaction History',
                subtitle: 'View your previous transactions',
                onTap: () => showComingSoon('Transaction History'),
              ),

              const SizedBox(height: 25),

              Center(
                child: TextButton.icon(
                  onPressed: logout,
                  icon: const Icon(Icons.logout),
                  label: const Text('Logout'),
                ),
              ),
            ],
          ),
        ),
      ),
    );
  }
}