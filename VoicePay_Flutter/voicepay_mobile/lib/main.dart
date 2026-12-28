import 'dart:convert';
import 'package:flutter/foundation.dart';
import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_tts/flutter_tts.dart';
import 'package:http/http.dart' as http;
import 'package:local_auth/local_auth.dart';
import 'package:mobile_scanner/mobile_scanner.dart';
import 'package:shared_preferences/shared_preferences.dart';
import 'package:speech_to_text/speech_to_text.dart' as stt;

const pine = Color(0xFF0B2E1E);
const sand = Color(0xFFF3EFE6);
const ivory = Color(0xFFFCFBF7);
const sage = Color(0xFFE5ECE4);
const taupe = Color(0xFFDCD5C7);
const ink = Color(0xFF1B1916);
const muted = Color(0xFF565047);
const amberBg = Color(0xFFF6E7C8);
const amberInk = Color(0xFF8A5311);

void main() => runApp(const VoicePayApp());

class Api {
  static const String baseUrl = 'http://127.0.0.1:8000';
  static String? token;
  static Future<void> loadToken() async {
    final p = await SharedPreferences.getInstance();
    token = p.getString('voicepay_token');
  }
  static Future<void> saveToken(String v) async {
    token = v;
    final p = await SharedPreferences.getInstance();
    await p.setString('voicepay_token', v);
  }
  static Future<void> logout() async {
    token = null;
    final p = await SharedPreferences.getInstance();
    await p.remove('voicepay_token');
  }
  static Future<Map<String, dynamic>> request(String path,
      {String method = 'GET', Map<String, dynamic>? body,
      Map<String, String>? form, bool auth = true}) async {
    final uri = Uri.parse('$baseUrl$path');
    final headers = <String, String>{'Accept': 'application/json'};
    if (auth && token != null) headers['Authorization'] = 'Bearer $token';
    late http.Response response;
    if (form != null) {
      final req = http.MultipartRequest(method, uri)..fields.addAll(form);
      req.headers.addAll(headers);
      response = await http.Response.fromStream(await req.send());
    } else if (method == 'POST') {
      headers['Content-Type'] = 'application/json';
      response = await http.post(uri, headers: headers, body: jsonEncode(body ?? {}));
    } else {
      response = await http.get(uri, headers: headers);
    }
    Map<String, dynamic> data = {};
    try { data = jsonDecode(response.body) as Map<String, dynamic>; } catch (_) {}
    if (response.statusCode < 200 || response.statusCode >= 300) {
      throw Exception(data['detail']?.toString() ?? 'Request failed (${response.statusCode}).');
    }
    return data;
  }
}

class Voice {
  static final tts = FlutterTts();
  static final speech = stt.SpeechToText();
  static Future<void> say(String text) async {
    await speech.stop();
    await tts.setLanguage('en-IN');
    await tts.setSpeechRate(0.45);
    await tts.speak(text);
  }
  static Future<String?> listen() async {
    final ok = await speech.initialize();
    if (!ok) return null;
    String? words;
    await speech.listen(onResult: (r) { if (r.finalResult) words = r.recognizedWords; });
    await Future.delayed(const Duration(seconds: 5));
    await speech.stop();
    return words;
  }
}

class VoicePayApp extends StatelessWidget {
  const VoicePayApp({super.key});
  @override
  Widget build(BuildContext context) => MaterialApp(
    title: 'VoicePay', debugShowCheckedModeBanner: false,
    theme: ThemeData(
      useMaterial3: true, scaffoldBackgroundColor: sand,
      fontFamily: 'Inter',
      colorScheme: ColorScheme.fromSeed(seedColor: pine, primary: pine,
        surface: ivory, onPrimary: Colors.white, onSurface: ink),
      appBarTheme: const AppBarTheme(
        backgroundColor: sand, foregroundColor: pine, elevation: 0,
        centerTitle: false, titleTextStyle: TextStyle(
          color: pine, fontSize: 18, fontWeight: FontWeight.w700)),
      inputDecorationTheme: InputDecorationTheme(
        filled: true, fillColor: ivory, labelStyle: const TextStyle(color: muted),
        hintStyle: const TextStyle(color: muted),
        contentPadding: const EdgeInsets.symmetric(horizontal: 16, vertical: 18),
        border: OutlineInputBorder(borderRadius: BorderRadius.circular(14),
          borderSide: const BorderSide(color: taupe)),
        enabledBorder: OutlineInputBorder(borderRadius: BorderRadius.circular(14),
          borderSide: const BorderSide(color: taupe)),
        focusedBorder: OutlineInputBorder(borderRadius: BorderRadius.circular(14),
          borderSide: const BorderSide(color: pine, width: 1.6))),
      cardTheme: CardThemeData(color: ivory, elevation: 0,
        shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(16),
          side: const BorderSide(color: taupe))),
      filledButtonTheme: FilledButtonThemeData(style: FilledButton.styleFrom(
        backgroundColor: pine, foregroundColor: Colors.white, minimumSize: const Size(0, 56),
        textStyle: const TextStyle(fontSize: 16, fontWeight: FontWeight.w700),
        shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(30)))),
      outlinedButtonTheme: OutlinedButtonThemeData(style: OutlinedButton.styleFrom(
        foregroundColor: pine, minimumSize: const Size(0, 56),
        side: const BorderSide(color: pine), textStyle: const TextStyle(fontWeight: FontWeight.w700),
        shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(30)))),
    ),
    home: const StartScreen(),
  );
}

TextStyle heading([double size = 26]) => TextStyle(fontSize: size, height: 1.2, color: pine, fontWeight: FontWeight.w800);
Widget pageIntro(String title, String subtitle) => Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
  Text(title, style: heading()), const SizedBox(height: 8),
  Text(subtitle, style: const TextStyle(fontSize: 15, color: muted, height: 1.4)),
]);
Widget demoBadge(String text) => Container(
  padding: const EdgeInsets.symmetric(horizontal: 11, vertical: 6),
  decoration: BoxDecoration(color: amberBg, borderRadius: BorderRadius.circular(30)),
  child: Text(text, style: const TextStyle(color: amberInk, fontSize: 12, fontWeight: FontWeight.w700)),
);
Widget pageBody(List<Widget> children) => SafeArea(child: ListView(
  padding: const EdgeInsets.fromLTRB(20, 16, 20, 28), children: children));
void showError(BuildContext context, Object e) => ScaffoldMessenger.of(context).showSnackBar(
  SnackBar(content: Text(e.toString().replaceFirst('Exception: ', ''))));

class StartScreen extends StatefulWidget {
  const StartScreen({super.key});
  @override State<StartScreen> createState() => _StartScreenState();
}
class _StartScreenState extends State<StartScreen> {
  @override void initState() { super.initState(); _open(); }
  Future<void> _open() async {
    await Api.loadToken();
    if (!mounted) return;
    if (Api.token != null) {
      try {
        await Api.request('/session');
        if (!mounted) return;
        Navigator.pushReplacement(context, MaterialPageRoute(builder: (_) => const HomeScreen()));
        return;
      } catch (_) { await Api.logout(); }
    }
    if (mounted) Navigator.pushReplacement(context, MaterialPageRoute(builder: (_) => const WelcomeScreen()));
  }
  @override Widget build(BuildContext context) => const Scaffold(
    body: Center(child: CircularProgressIndicator(color: pine)));
}

class WelcomeScreen extends StatelessWidget {
  const WelcomeScreen({super.key});
  @override Widget build(BuildContext context) => Scaffold(body: SafeArea(
    child: Padding(padding: const EdgeInsets.all(24), child: Column(
      mainAxisAlignment: MainAxisAlignment.center, children: [
        const Spacer(),
        Container(width: 104, height: 104, decoration: BoxDecoration(
          color: sage, borderRadius: BorderRadius.circular(30)),
          child: const Icon(Icons.account_balance_wallet_outlined, size: 58, color: pine)),
        const SizedBox(height: 20),
        Text('VoicePay', style: heading(34)),
        const SizedBox(height: 10),
        const Text('An accessible simulated wallet', style: TextStyle(fontSize: 17, color: ink)),
        const SizedBox(height: 6),
        const Text('Voice guidance and support', style: TextStyle(fontSize: 14, color: muted)),
        const Spacer(),
        SizedBox(width: double.infinity, child: FilledButton(
          onPressed: () => Navigator.push(context, MaterialPageRoute(builder: (_) => const AuthScreen(register: false))),
          child: const Text('Log In'))),
        const SizedBox(height: 12),
        SizedBox(width: double.infinity, child: OutlinedButton(
          onPressed: () => Navigator.push(context, MaterialPageRoute(builder: (_) => const AuthScreen(register: true))),
          child: const Text('Create Account'))),
        const SizedBox(height: 28), demoBadge('Demo only • No real bank or UPI payments'),
        const SizedBox(height: 12),
      ]))));
}

class AuthScreen extends StatefulWidget {
  final bool register;
  const AuthScreen({super.key, required this.register});
  @override State<AuthScreen> createState() => _AuthScreenState();
}
class _AuthScreenState extends State<AuthScreen> {
  final name = TextEditingController(), phone = TextEditingController(), pin = TextEditingController();
  bool busy = false, hidePin = true;
  @override void dispose() { name.dispose(); phone.dispose(); pin.dispose(); super.dispose(); }
  Future<void> submit() async {
    if (busy) return;
    if (phone.text.trim().isEmpty || pin.text.length != 4 ||
        (widget.register && name.text.trim().isEmpty)) {
      ScaffoldMessenger.of(context).showSnackBar(const SnackBar(
        content: Text('Enter all details. PIN must contain exactly four digits.'))); return;
    }
    setState(() => busy = true);
    try {
      final r = widget.register
        ? await Api.request('/register', method: 'POST', auth: false, body: {
            'name': name.text.trim(), 'phone': phone.text.trim(), 'pin': pin.text})
        : await Api.request('/login-pin', method: 'POST', auth: false, form: {
            'phone': phone.text.trim(), 'pin': pin.text});
      await Api.saveToken(r['session_token'].toString());
      if (!mounted) return;
      await Voice.say(widget.register ? 'Registration successful. Welcome to VoicePay.' : 'Login successful. Welcome back.');
      if (!mounted) return;
      Navigator.pushAndRemoveUntil(context, MaterialPageRoute(builder: (_) => const HomeScreen()), (_) => false);
    } catch (e) { if (mounted) showError(context, e); }
    finally { if (mounted) setState(() => busy = false); }
  }
  Widget field(String label, TextEditingController c, {bool secret = false, TextInputType type = TextInputType.text}) =>
    Padding(padding: const EdgeInsets.only(bottom: 14), child: TextField(
      controller: c, obscureText: secret && hidePin, keyboardType: type,
      inputFormatters: secret ? [FilteringTextInputFormatter.digitsOnly, LengthLimitingTextInputFormatter(4)]
        : type == TextInputType.phone ? [FilteringTextInputFormatter.digitsOnly, LengthLimitingTextInputFormatter(10)] : null,
      decoration: InputDecoration(labelText: label,
        suffixIcon: secret ? IconButton(tooltip: hidePin ? 'Show PIN' : 'Hide PIN',
          icon: Icon(hidePin ? Icons.visibility : Icons.visibility_off, color: pine),
          onPressed: () => setState(() => hidePin = !hidePin)) : null)));
  @override Widget build(BuildContext context) => Scaffold(
    appBar: AppBar(leading: IconButton(icon: const Icon(Icons.arrow_back),
      onPressed: () => Navigator.pop(context)), title: Text(widget.register ? 'Create Account' : 'Log In')),
    body: pageBody([
      pageIntro(widget.register ? 'Registration' : 'Welcome back',
        widget.register ? 'Enter your details. Voice guidance is available.' : 'Voice guidance is available.'),
      const SizedBox(height: 26),
      if (widget.register) field('Full name', name),
      field('Mobile number', phone, type: TextInputType.phone),
      field('4-digit PIN', pin, secret: true, type: TextInputType.number),
      const SizedBox(height: 8),
      SizedBox(width: double.infinity, child: FilledButton(
        onPressed: busy ? null : submit, child: Text(busy ? 'Please wait...' : widget.register ? 'Register' : 'Log In'))),
      const SizedBox(height: 12),
      SizedBox(width: double.infinity, child: FilledButton.tonalIcon(
        style: FilledButton.styleFrom(backgroundColor: sage, foregroundColor: pine),
        onPressed: () async {
          final words = await Voice.listen();
          await Voice.say(words == null
            ? 'Voice input is unavailable. You can type your details. Never speak your PIN.'
            : 'Please type your details using the keyboard. Enter your PIN privately and do not speak it.');
        }, icon: const Icon(Icons.mic), label: const Text('Voice help'))),
    ]));
}

class HomeScreen extends StatelessWidget {
  const HomeScreen({super.key});
  void open(BuildContext c, int i) {
    final pages = <Widget>[const RecipientScreen(), const QRScreen(), const BalanceScreen(), const HistoryScreen(), const ProfileScreen()];
    Navigator.push(c, MaterialPageRoute(builder: (_) => pages[i]));
  }
  Future<void> assistant(BuildContext c) async {
    await Voice.say('VoicePay assistant. I can guide you through sending money, checking your balance, or viewing transactions. I cannot authorize or execute a payment.');
    final words = await Voice.listen();
    if (words == null || !c.mounted) return;
    final q = words.toLowerCase();
    if (q.contains('send')) { if (c.mounted) Navigator.push(c, MaterialPageRoute(builder: (_) => const RecipientScreen())); }
    else if (q.contains('balance')) { if (c.mounted) Navigator.push(c, MaterialPageRoute(builder: (_) => const BalanceScreen())); }
    else if (q.contains('history') || q.contains('transaction')) { if (c.mounted) Navigator.push(c, MaterialPageRoute(builder: (_) => const HistoryScreen())); }
    else { await Voice.say('I can help with sending money, checking balance, and transaction history.'); }
  }
  @override Widget build(BuildContext context) {
    const labels = ['Send Money', 'Scan QR', 'Check Balance', 'Transaction History', 'Profile'];
    const icons = [Icons.send_rounded, Icons.qr_code_scanner, Icons.account_balance_wallet_outlined, Icons.history, Icons.person_outline];
    return Scaffold(
      appBar: AppBar(title: Row(children: [const Icon(Icons.account_balance_wallet_outlined, color: pine),
        const SizedBox(width: 8), Text('VoicePay', style: heading(20))]),
        actions: [TextButton.icon(onPressed: () async {
          await Api.logout();
          if (context.mounted) Navigator.pushAndRemoveUntil(context, MaterialPageRoute(builder: (_) => const WelcomeScreen()), (_) => false);
        }, icon: const Icon(Icons.logout, size: 18), label: const Text('Log out'))]),
      body: SafeArea(child: Column(children: [
        Expanded(child: ListView(padding: const EdgeInsets.fromLTRB(20, 22, 20, 12), children: [
          Text('Your Wallet', style: heading(27)),
          const SizedBox(height: 8),
          const Text('Choose an option to continue.', style: TextStyle(color: muted, fontSize: 15)),
          const SizedBox(height: 22),
          for (int i = 0; i < labels.length; i++) ...[
            SizedBox(height: 64, width: double.infinity, child: FilledButton.tonal(
              style: FilledButton.styleFrom(backgroundColor: sage, foregroundColor: pine,
                padding: const EdgeInsets.symmetric(horizontal: 18),
                shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(16),
                  side: const BorderSide(color: taupe))),
              onPressed: () => open(context, i),
              child: Row(children: [Icon(icons[i], size: 25), const SizedBox(width: 16),
                Expanded(child: Text(labels[i], style: const TextStyle(color: ink, fontSize: 16, fontWeight: FontWeight.w700))),
                const Icon(Icons.chevron_right, color: pine)]))),
            const SizedBox(height: 12),
          ],
        ])),
        Padding(padding: const EdgeInsets.fromLTRB(20, 8, 20, 18), child: SizedBox(
          width: double.infinity, child: FilledButton.icon(
            onPressed: () => assistant(context), icon: const Icon(Icons.mic),
            label: const Text('Ask VoicePay Assistant')))),
      ])));
  }
}

class RecipientScreen extends StatefulWidget {
  const RecipientScreen({super.key});
  @override State<RecipientScreen> createState() => _RecipientScreenState();
}
class _RecipientScreenState extends State<RecipientScreen> {
  final search = TextEditingController();
  List<Map<String, dynamic>> registered = [];
  bool loading = true;
  @override void initState() { super.initState(); load(); }
  @override void dispose() { search.dispose(); super.dispose(); }
  Future<void> load() async {
    try { final r = await Api.request('/recipients'); registered = List<Map<String, dynamic>>.from(r['recipients'] ?? []); }
    catch (e) { if (mounted) showError(context, e); }
    if (mounted) setState(() => loading = false);
  }
  List<Map<String, dynamic>> get filtered {
    final q = search.text.trim().toLowerCase();
    if (q.isEmpty) return registered;
    return registered.where((p) => p['name'].toString().toLowerCase().contains(q) || p['phone'].toString().contains(q)).toList();
  }
  @override Widget build(BuildContext context) {
    final samples = [
      {'name':'Aarav Demo','phone':'9000000001'},
      {'name':'Ananya Sample','phone':'9000000002'},
      {'name':'Rahul Demo','phone':'9000000003'}];
    return Scaffold(appBar: AppBar(leading: BackButton(), title: const Text('Choose Recipient')),
      body: pageBody([
        pageIntro('Find a recipient', 'Choose a registered VoicePay user. Demo examples cannot receive payments.'),
        const SizedBox(height: 20),
        TextField(controller: search, onChanged: (_) => setState(() {}),
          decoration: const InputDecoration(hintText: 'Search registered users', prefixIcon: Icon(Icons.search))),
        const SizedBox(height: 12),
        SizedBox(width: double.infinity, child: FilledButton.tonalIcon(
          style: FilledButton.styleFrom(backgroundColor: sage, foregroundColor: pine),
          onPressed: () async {
            await Voice.say('Say the name or mobile number of a registered VoicePay user.');
            final w = await Voice.listen(); if (w != null && mounted) setState(() => search.text = w);
          }, icon: const Icon(Icons.mic), label: const Text('Search by voice'))),
        const SizedBox(height: 24),
        const Text('Registered VoicePay users', style: TextStyle(fontSize: 17, fontWeight: FontWeight.w800, color: pine)),
        const SizedBox(height: 10),
        if (loading) const Center(child: CircularProgressIndicator())
        else if (filtered.isEmpty) const Card(child: Padding(padding: EdgeInsets.all(18),
          child: Text('No matching registered users found.', style: TextStyle(color: muted))))
        else ...filtered.map((p) => Card(child: ListTile(
          contentPadding: const EdgeInsets.symmetric(horizontal: 14, vertical: 5),
          leading: const CircleAvatar(backgroundColor: sage, child: Icon(Icons.person, color: pine)),
          title: Text(p['name'].toString(), style: const TextStyle(fontWeight: FontWeight.w700)),
          subtitle: Text(p['phone'].toString()), trailing: const Icon(Icons.chevron_right, color: pine),
          onTap: () => Navigator.push(context, MaterialPageRoute(builder: (_) => AmountScreen(recipient: p)))))),
        const SizedBox(height: 22),
        const Text('Demo examples (not payable)', style: TextStyle(fontSize: 17, fontWeight: FontWeight.w800, color: pine)),
        const SizedBox(height: 8),
        ...samples.map((p) => Card(child: ListTile(
          leading: const CircleAvatar(backgroundColor: sage, child: Icon(Icons.person_outline, color: pine)),
          title: Text(p['name']!), subtitle: Text('****${p['phone']!.substring(6)}'),
          trailing: demoBadge('Sample')))),
      ]));
  }
}

class AmountScreen extends StatefulWidget {
  final Map<String, dynamic> recipient;
  const AmountScreen({super.key, required this.recipient});
  @override State<AmountScreen> createState() => _AmountScreenState();
}
class _AmountScreenState extends State<AmountScreen> {
  final amount = TextEditingController();
  final presets = [500,1000,2000,2500,3000,4000,5000];
  @override void dispose() { amount.dispose(); super.dispose(); }
  void review() {
    final v = double.tryParse(amount.text);
    if (v == null || v <= 0 || v > 5000) {
      ScaffoldMessenger.of(context).showSnackBar(const SnackBar(content: Text('Enter an amount greater than zero and not more than ₹5,000.'))); return;
    }
    Navigator.push(context, MaterialPageRoute(builder: (_) => ReviewPaymentScreen(recipient: widget.recipient, amount: v)));
  }
  @override Widget build(BuildContext context) => Scaffold(appBar: AppBar(leading: const BackButton(), title: const Text('Enter Amount')),
    body: pageBody([
      pageIntro('Send money', 'To ${widget.recipient['name']}'),
      const SizedBox(height: 24),
      TextField(controller: amount, keyboardType: const TextInputType.numberWithOptions(decimal: true),
        inputFormatters: [FilteringTextInputFormatter.allow(RegExp(r'[0-9.]'))],
        decoration: const InputDecoration(prefixText: '₹ ', labelText: 'Custom amount')),
      const SizedBox(height: 22),
      const Text('Choose an amount', style: TextStyle(fontSize: 17, color: pine, fontWeight: FontWeight.w700)),
      const SizedBox(height: 12),
      Wrap(spacing: 10, runSpacing: 10, children: presets.map((v) => ChoiceChip(
        label: Text('₹$v'), selected: amount.text == '$v',
        onSelected: (_) => setState(() => amount.text = '$v'))).toList()),
      const SizedBox(height: 28),
      SizedBox(width: double.infinity, child: FilledButton(onPressed: review, child: const Text('Review Payment'))),
      TextButton.icon(onPressed: () async {
        await Voice.say('Please say the amount in rupees. Do not speak your PIN.');
        final w = await Voice.listen(); if (w != null) {
          final m = RegExp(r'\d+(?:\.\d{1,2})?').firstMatch(w);
          if (m != null && mounted) setState(() => amount.text = m.group(0)!);
        }
      }, icon: const Icon(Icons.mic), label: const Text('Speak amount')),
    ]));
}

class ReviewPaymentScreen extends StatefulWidget {
  final Map<String, dynamic> recipient; final double amount;
  const ReviewPaymentScreen({super.key, required this.recipient, required this.amount});
  @override State<ReviewPaymentScreen> createState() => _ReviewPaymentScreenState();
}
class _ReviewPaymentScreenState extends State<ReviewPaymentScreen> {
  final pin = TextEditingController(); bool busy = false, hidePin = true;
  @override void dispose() { pin.dispose(); super.dispose(); }
  Future<void> pay() async {
    if (pin.text.length != 4) { ScaffoldMessenger.of(context).showSnackBar(const SnackBar(content: Text('Enter your four digit PIN.'))); return; }
    setState(() => busy = true);
    try {
      final prepared = await Api.request('/prepare-payment', method: 'POST', body: {
        'recipient_user_id': widget.recipient['id'], 'amount': widget.amount});
      final confirmed = await Api.request('/confirm-payment', method: 'POST', body: {'confirmation_token': prepared['confirmation_token']});
      if (confirmed['confirmed'] != true) throw Exception('Payment details were not confirmed.');
      final result = await Api.request('/pay', method: 'POST', body: {
        'amount': widget.amount, 'pin': pin.text, 'confirmation_token': prepared['confirmation_token'],
        'idempotency_key': DateTime.now().microsecondsSinceEpoch.toString().padRight(16, '0')});
      if (!mounted) return;
      await Voice.say('Simulated payment successful. ${widget.amount} rupees sent to ${widget.recipient['name']}.');
      if (!mounted) return;
      Navigator.pushReplacement(context, MaterialPageRoute(builder: (_) => PaymentResultScreen(result: result)));
    } catch (e) { if (mounted) showError(context, e); }
    finally { if (mounted) setState(() => busy = false); }
  }
  @override Widget build(BuildContext context) => Scaffold(appBar: AppBar(leading: const BackButton(), title: const Text('Confirm Payment')),
    body: pageBody([
      const Icon(Icons.verified_user_outlined, color: pine, size: 56),
      pageIntro('Review carefully', 'Check the recipient and amount before confirming.'),
      const SizedBox(height: 18),
      Card(child: ListTile(title: const Text('Recipient'), subtitle: Text(widget.recipient['name'].toString()))),
      Card(child: ListTile(title: const Text('Mobile number'), subtitle: Text(widget.recipient['phone'].toString()))),
      Card(child: ListTile(title: const Text('Amount'), subtitle: Text('₹${widget.amount.toStringAsFixed(2)}'))),
      const SizedBox(height: 12),
      const Text('Enter your PIN to authorize this simulated transfer.', style: TextStyle(color: muted)),
      const SizedBox(height: 14),
      TextField(controller: pin, obscureText: hidePin, keyboardType: TextInputType.number,
        inputFormatters: [FilteringTextInputFormatter.digitsOnly, LengthLimitingTextInputFormatter(4)],
        decoration: InputDecoration(labelText: '4-digit PIN', suffixIcon: IconButton(
          onPressed: () => setState(() => hidePin = !hidePin),
          icon: Icon(hidePin ? Icons.visibility : Icons.visibility_off)))),
      const SizedBox(height: 18),
      SizedBox(width: double.infinity, child: FilledButton(onPressed: busy ? null : pay,
        child: Text(busy ? 'Processing...' : 'Confirm and Pay'))),
      TextButton(onPressed: () => Voice.say('You are about to send ${widget.amount} rupees to ${widget.recipient['name']}.'),
        child: const Text('Read payment details aloud')),
    ]));
}

class PaymentResultScreen extends StatelessWidget {
  final Map<String, dynamic> result;
  const PaymentResultScreen({super.key, required this.result});
  @override Widget build(BuildContext context) => Scaffold(appBar: AppBar(title: const Text('Payment Result')),
    body: Center(child: Padding(padding: const EdgeInsets.all(24), child: Column(
      mainAxisAlignment: MainAxisAlignment.center, children: [
        const Icon(Icons.check_circle_outline, color: pine, size: 76),
        Text('Payment completed', style: heading(25)), const SizedBox(height: 12),
        Text(result['message']?.toString() ?? 'Your simulated payment was processed.', textAlign: TextAlign.center),
        const SizedBox(height: 24), SizedBox(width: double.infinity, child: FilledButton(
          onPressed: () => Navigator.pushAndRemoveUntil(context, MaterialPageRoute(builder: (_) => const HomeScreen()), (_) => false),
          child: const Text('Back to Home'))),
      ]))));
}

class BalanceScreen extends StatefulWidget {
  const BalanceScreen({super.key});
  @override State<BalanceScreen> createState() => _BalanceScreenState();
}
class _BalanceScreenState extends State<BalanceScreen> {
  double? balance; String? error; bool checking = true, unlocked = false;
  @override void initState() { super.initState(); authenticate(); }
  Future<void> authenticate() async {
    bool ok = false;
    if (!kIsWeb) {
      try { ok = await LocalAuthentication().authenticate(
        localizedReason: 'Verify your identity to view your VoicePay balance.',
        options: const AuthenticationOptions(biometricOnly: true, stickyAuth: true)); } catch (_) {}
    }
    if (!ok && mounted) ok = await pinFallback();
    if (!mounted) return;
    if (!ok) { setState(() { checking = false; error = 'Authentication was not completed. Your balance remains hidden.'; }); return; }
    setState(() { unlocked = true; checking = true; error = null; });
    try {
      final r = await Api.request('/balance');
      if (mounted) setState(() => balance = (r['balance'] as num).toDouble());
    } catch (e) { if (mounted) setState(() => error = e.toString()); }
    if (mounted) setState(() => checking = false);
  }
  Future<bool> pinFallback() async {
    final c = TextEditingController();
    final entered = await showDialog<String>(context: context, barrierDismissible: false,
      builder: (d) => AlertDialog(title: const Text('Biometrics unavailable'),
        content: Column(mainAxisSize: MainAxisSize.min, children: [
          const Text('Use your four-digit VoicePay PIN for this prototype balance check.'),
          const SizedBox(height: 12), TextField(controller: c, autofocus: true, obscureText: true,
            keyboardType: TextInputType.number,
            inputFormatters: [FilteringTextInputFormatter.digitsOnly, LengthLimitingTextInputFormatter(4)],
            decoration: const InputDecoration(labelText: '4-digit PIN'))]),
        actions: [TextButton(onPressed: () => Navigator.pop(d), child: const Text('Cancel')),
          FilledButton(onPressed: () => Navigator.pop(d, c.text), child: const Text('Verify'))]));
    c.dispose();
    if (entered == null || entered.length != 4) return false;
    try { final r = await Api.request('/verify-pin', method: 'POST', body: {'pin': entered}); return r['verified'] == true; }
    catch (e) { if (mounted) setState(() => error = e.toString().replaceFirst('Exception: ', '')); return false; }
  }
  @override Widget build(BuildContext context) => Scaffold(appBar: AppBar(leading: const BackButton(), title: const Text('Check Balance')),
    body: Center(child: checking ? const CircularProgressIndicator(color: pine)
      : error != null ? Padding(padding: const EdgeInsets.all(24), child: Text(error!, textAlign: TextAlign.center))
      : unlocked && balance != null ? Column(mainAxisAlignment: MainAxisAlignment.center, children: [
        const Icon(Icons.account_balance_wallet_outlined, color: pine, size: 66),
        const SizedBox(height: 14), const Text('Available balance', style: TextStyle(color: muted, fontSize: 17)),
        Text('₹${balance!.toStringAsFixed(2)}', style: heading(34)),
        const SizedBox(height: 8), const Text('Simulated wallet balance', style: TextStyle(color: muted)),
      ]) : const Text('Balance is locked.')));
}

class HistoryScreen extends StatefulWidget {
  const HistoryScreen({super.key});
  @override State<HistoryScreen> createState() => _HistoryScreenState();
}
class _HistoryScreenState extends State<HistoryScreen> {
  List<Map<String, dynamic>> transactions = []; bool loading = true; String? error;
  @override void initState() { super.initState(); load(); }
  Future<void> load() async {
    try { final r = await Api.request('/transactions'); transactions = List<Map<String, dynamic>>.from(r['transactions'] ?? []); }
    catch (e) { error = e.toString(); }
    if (mounted) setState(() => loading = false);
  }
  @override Widget build(BuildContext context) {
    final demo = [
      {'title':'To Aarav Demo','date':'27 Dec • 10:30 AM','amount':'₹500.00','type':'out'},
      {'title':'From Ananya Sample','date':'26 Dec • 2:15 PM','amount':'₹1,000.00','type':'in'},
      {'title':'To Rahul Demo','date':'25 Dec • 9:45 AM','amount':'₹250.00','type':'out'}];
    return Scaffold(appBar: AppBar(leading: const BackButton(), title: const Text('Transaction History')),
      body: loading ? const Center(child: CircularProgressIndicator(color: pine))
      : error != null ? Center(child: Padding(padding: const EdgeInsets.all(20), child: Text(error!)))
      : pageBody([
        pageIntro('Wallet activity', 'A record of activity in your simulated wallet.'),
        if (transactions.isEmpty) ...[
          const SizedBox(height: 18),
          Container(padding: const EdgeInsets.all(14), decoration: BoxDecoration(color: sage, borderRadius: BorderRadius.circular(14)),
            child: const Text('No real transactions yet. The entries below are demo examples.',
              style: TextStyle(color: pine, fontWeight: FontWeight.w600))),
          const SizedBox(height: 12),
          ...demo.map((r) => Card(child: ListTile(
            contentPadding: const EdgeInsets.symmetric(horizontal: 14, vertical: 5),
            leading: CircleAvatar(backgroundColor: sage, child: Icon(r['type'] == 'in' ? Icons.south_west : Icons.north_east, color: pine)),
            title: Text(r['title']!), subtitle: Text(r['date']!),
            trailing: Column(mainAxisAlignment: MainAxisAlignment.center, crossAxisAlignment: CrossAxisAlignment.end,
              children: [Text(r['amount']!, style: const TextStyle(fontWeight: FontWeight.w700)), const SizedBox(height: 4), demoBadge('Demo')])))),
        ] else ...transactions.map((t) {
          final incoming = t['transaction_type'] == 'incoming';
          return Card(child: ListTile(
            leading: CircleAvatar(backgroundColor: sage, child: Icon(incoming ? Icons.south_west : Icons.north_east, color: pine)),
            title: Text(incoming ? 'From ${t['sender_name']}' : 'To ${t['receiver_name']}'),
            subtitle: Text('${t['status']} • ${t['created_at'] ?? ''}'),
            trailing: Text('₹${t['amount']}', style: const TextStyle(fontWeight: FontWeight.w700))));
        }),
      ]));
  }
}

class ProfileScreen extends StatelessWidget {
  const ProfileScreen({super.key});
  @override Widget build(BuildContext context) => Scaffold(appBar: AppBar(leading: const BackButton(), title: const Text('Profile')),
    body: pageBody([
      const SizedBox(height: 10),
      const Center(child: CircleAvatar(radius: 43, backgroundColor: pine,
        child: Icon(Icons.person, color: Colors.white, size: 46))),
      const SizedBox(height: 16),
      Text('VoicePay Account', textAlign: TextAlign.center, style: heading(23)),
      const SizedBox(height: 10), Center(child: demoBadge('Demo Only • Simulated Wallet')),
      const SizedBox(height: 24),
      const Card(child: ListTile(
        contentPadding: EdgeInsets.all(14), leading: Icon(Icons.security, color: pine, size: 28),
        title: Text('Authentication', style: TextStyle(fontWeight: FontWeight.w700)),
        subtitle: Text('Designed for backend verification of a 4-digit PIN.'))),
      const Card(child: ListTile(
        contentPadding: EdgeInsets.all(14), leading: Icon(Icons.fingerprint, color: pine, size: 28),
        title: Text('Balance Access', style: TextStyle(fontWeight: FontWeight.w700)),
        subtitle: Text('Designed for device biometrics with a PIN fallback.'))),
      const Card(child: ListTile(
        contentPadding: EdgeInsets.all(14), leading: Icon(Icons.account_balance_wallet_outlined, color: pine, size: 28),
        title: Text('Wallet Type', style: TextStyle(fontWeight: FontWeight.w700)),
        subtitle: Text('Simulated wallet. No bank or UPI connection.'))),
      const SizedBox(height: 16),
      const Text('PIN verification and biometrics are design previews in this prototype.',
        textAlign: TextAlign.center, style: TextStyle(color: muted, fontSize: 13)),
    ]));
}

class QRScreen extends StatefulWidget {
  const QRScreen({super.key});
  @override State<QRScreen> createState() => _QRScreenState();
}
class _QRScreenState extends State<QRScreen> {
  String? value; bool cameraError = false;
  @override Widget build(BuildContext context) => Scaffold(appBar: AppBar(leading: const BackButton(), title: const Text('Scan QR')),
    body: pageBody([
      pageIntro('Scan a QR code', 'Use your camera or upload an image.'),
      const SizedBox(height: 20),
      Container(width: double.infinity, constraints: const BoxConstraints(minHeight: 300),
        padding: const EdgeInsets.all(22),
        decoration: BoxDecoration(color: ivory, borderRadius: BorderRadius.circular(20),
          border: Border.all(color: taupe, width: 1.5)),
        child: value != null ? Column(mainAxisAlignment: MainAxisAlignment.center, children: [
          const Icon(Icons.qr_code_2, color: pine, size: 58),
          const SizedBox(height: 14), const Text('QR content detected', style: TextStyle(fontWeight: FontWeight.w800, color: pine)),
          const SizedBox(height: 8), SelectableText(value!, textAlign: TextAlign.center),
          const SizedBox(height: 14), OutlinedButton(onPressed: () => setState(() => value = null), child: const Text('Scan another')),
        ]) : Column(mainAxisAlignment: MainAxisAlignment.center, children: [
          const Icon(Icons.camera_alt_outlined, color: pine, size: 54),
          const SizedBox(height: 14),
          Text(cameraError ? 'Camera unavailable' : 'Camera permission required',
            style: const TextStyle(fontSize: 18, fontWeight: FontWeight.w800, color: pine), textAlign: TextAlign.center),
          const SizedBox(height: 8),
          const Text('Allow camera access in your browser settings, then try again. You can also upload a QR image.',
            textAlign: TextAlign.center, style: TextStyle(color: muted, height: 1.4)),
        ])),
      const SizedBox(height: 14),
      SizedBox(width: double.infinity, child: FilledButton(onPressed: () {
        setState(() => cameraError = true);
        ScaffoldMessenger.of(context).showSnackBar(const SnackBar(
          content: Text('If camera access is blocked, allow it in browser settings and reload the app.')));
      }, child: const Text('Try Again'))),
      const SizedBox(height: 10),
      SizedBox(width: double.infinity, child: OutlinedButton.icon(
        onPressed: () => ScaffoldMessenger.of(context).showSnackBar(const SnackBar(
          content: Text('Image upload is not enabled in this build. Use the camera scanner on a supported device.')),
        ), icon: const Icon(Icons.upload_file), label: const Text('Upload QR Image'))),
      const SizedBox(height: 18),
      const Text('Scanning only reads QR content. It does not initiate a payment.',
        textAlign: TextAlign.center, style: TextStyle(color: muted, fontSize: 13)),
    ]));
  }
