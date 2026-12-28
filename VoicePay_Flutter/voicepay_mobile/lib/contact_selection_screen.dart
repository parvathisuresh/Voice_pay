import 'package:material_ui/material_ui.dart';
import 'voice_service.dart';

class ContactSelectionScreen extends StatefulWidget {
  const ContactSelectionScreen({super.key});

  @override
  State<ContactSelectionScreen> createState() =>
      _ContactSelectionScreenState();
}

class _ContactSelectionScreenState
    extends State<ContactSelectionScreen> {
  final VoiceService _voiceService = VoiceService();
  final TextEditingController _searchController =
      TextEditingController();

  final List<Map<String, String>> contacts = [
    {'name': 'Rahul', 'mobile': '9876543210'},
    {'name': 'Anjali', 'mobile': '9876543211'},
    {'name': 'Arun', 'mobile': '9876543212'},
    {'name': 'Priya', 'mobile': '9876543213'},
    {'name': 'Neha', 'mobile': '9876543214'},
  ];

  String searchQuery = '';

  final String instructions =
      'You are on the Send Money contact selection page. '
      'Search for a recipient by saying their name or mobile number. '
      'You can also type in the search box. '
      'Say Clear Search to clear the search. '
      'Say Repeat for instructions, Help for commands, '
      'or Go Back to return to the home page.';

  @override
  void initState() {
    super.initState();
    startContactInteraction();
  }

  Future<void> startContactInteraction() async {
    bool available = await _voiceService.initialize();

    if (!mounted) return;

    await _voiceService.speak(instructions);

    if (available && mounted) {
      listenForCommands();
    }
  }

  void listenForCommands() {
    _voiceService.listen((command) {
      if (!mounted) return;
      handleVoiceCommand(command.toLowerCase().trim());
    });
  }

  Future<void> handleVoiceCommand(String command) async {
    if (command.contains('go back') ||
        command == 'back' ||
        command == 'cancel') {
      await _voiceService.stop();

      if (mounted) {
        Navigator.pop(context);
      }
      return;
    }

    if (command.contains('repeat')) {
      await _voiceService.speak(instructions);
      listenForCommands();
      return;
    }

    if (command.contains('help')) {
      await _voiceService.speak(
        'Say a contact name or mobile number to search. '
        'Say Clear Search to remove the search. '
        'You can also select a contact by saying Select '
        'followed by the contact name.',
      );
      listenForCommands();
      return;
    }

    if (command.contains('clear search')) {
      setState(() {
        searchQuery = '';
        _searchController.clear();
      });

      await _voiceService.speak('Search cleared.');
      listenForCommands();
      return;
    }

    bool selecting = command.startsWith('select ');

    String query = command
        .replaceFirst('search for ', '')
        .replaceFirst('search ', '')
        .replaceFirst('find ', '')
        .replaceFirst('select ', '')
        .trim();

    setState(() {
      searchQuery = query;
      _searchController.text = query;
    });

    final matches = filteredContacts;

    if (matches.isEmpty) {
      await _voiceService.speak(
        'No matching contacts found. Please try another name or number.',
      );
      listenForCommands();
      return;
    }

    if (selecting && matches.length == 1) {
      await selectContact(matches.first);
      return;
    }

    if (matches.length == 1) {
      await _voiceService.speak(
        'Found ${matches.first['name']}. '
        'Say Select ${matches.first['name']} to choose this contact.',
      );
    } else {
      await _voiceService.speak(
        '${matches.length} contacts found. '
        'Please say Select followed by the contact name.',
      );
    }

    listenForCommands();
  }

  List<Map<String, String>> get filteredContacts {
    if (searchQuery.isEmpty) {
      return contacts;
    }

    return contacts.where((contact) {
      final name = contact['name']!.toLowerCase();
      final mobile = contact['mobile']!;

      return name.contains(searchQuery.toLowerCase()) ||
          mobile.contains(searchQuery);
    }).toList();
  }

  Future<void> selectContact(
      Map<String, String> contact) async {
    await _voiceService.stop();

    if (!mounted) return;

    await _voiceService.speak(
      '${contact['name']} selected. '
      'We will proceed to the amount entry page.',
    );

    if (!mounted) return;

    ScaffoldMessenger.of(context).showSnackBar(
      SnackBar(
        content: Text(
          '${contact['name']} selected. Amount entry will be added next.',
        ),
      ),
    );

    listenForCommands();
  }

  Future<void> startVoiceSearch() async {
    await _voiceService.speak(
      'Please say the recipient name or mobile number.',
    );

    if (!mounted) return;

    listenForCommands();
  }

  @override
  void dispose() {
    _voiceService.stop();
    _searchController.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final visibleContacts = filteredContacts;

    return Scaffold(
      appBar: AppBar(
        title: const Text('Send Money'),
        backgroundColor: const Color(0xFF00695C),
        foregroundColor: Colors.white,
        leading: IconButton(
          icon: const Icon(Icons.arrow_back),
          onPressed: () async {
            final navigator = Navigator.of(context);

            await _voiceService.stop();

            if (!mounted) return;

            navigator.pop();
          },
        ),
      ),

      body: Padding(
        padding: const EdgeInsets.all(20),

        child: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            const Text(
              'Select Recipient',
              style: TextStyle(
                fontSize: 24,
                fontWeight: FontWeight.bold,
                color: Color(0xFF263238),
              ),
            ),

            const SizedBox(height: 8),

            const Text(
              'Search for the person you want to send money to.',
              style: TextStyle(
                fontSize: 15,
                color: Colors.grey,
              ),
            ),

            const SizedBox(height: 20),

            TextField(
              controller: _searchController,
              onChanged: (value) {
                setState(() {
                  searchQuery = value.trim();
                });
              },
              decoration: InputDecoration(
                hintText: 'Search name or mobile number',
                prefixIcon: const Icon(Icons.search),
                suffixIcon: IconButton(
                  icon: const Icon(Icons.mic),
                  onPressed: startVoiceSearch,
                ),
                border: OutlineInputBorder(
                  borderRadius: BorderRadius.circular(12),
                ),
              ),
            ),

            const SizedBox(height: 20),

            const Text(
              'Your Contacts',
              style: TextStyle(
                fontSize: 18,
                fontWeight: FontWeight.bold,
              ),
            ),

            const SizedBox(height: 12),

            Expanded(
              child: visibleContacts.isEmpty
                  ? const Center(
                      child: Text('No contacts found.'),
                    )
                  : ListView.builder(
                      itemCount: visibleContacts.length,
                      itemBuilder: (context, index) {
                        final contact = visibleContacts[index];

                        return Card(
                          margin: const EdgeInsets.only(bottom: 10),

                          child: ListTile(
                            leading: CircleAvatar(
                              backgroundColor:
                                  const Color(0xFFE0F2F1),
                              child: Text(
                                contact['name']![0],
                                style: const TextStyle(
                                  color: Color(0xFF00695C),
                                  fontWeight: FontWeight.bold,
                                ),
                              ),
                            ),

                            title: Text(
                              contact['name']!,
                              style: const TextStyle(
                                fontWeight: FontWeight.bold,
                              ),
                            ),

                            subtitle: Text(contact['mobile']!),

                            trailing: const Icon(
                              Icons.arrow_forward_ios,
                              size: 16,
                            ),

                            onTap: () {
                              selectContact(contact);
                            },
                          ),
                        );
                      },
                    ),
            ),

            const SizedBox(height: 10),

            const Center(
              child: Text(
                'Voice commands: Search, Select, Repeat, Help, Go Back',
                textAlign: TextAlign.center,
                style: TextStyle(
                  fontSize: 12,
                  color: Colors.grey,
                ),
              ),
            ),
          ],
        ),
      ),
    );
  }
}