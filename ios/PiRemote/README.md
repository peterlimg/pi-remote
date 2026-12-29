# Pi Remote for iPhone

This client loads the host's existing web UI in a persistent WKWebView. The web app owns login, chat, the ring and session creation. Releasing a full pull opens an empty conversation in the current folder with the same model and reasoning effort. The list’s New session button still lets you choose a project. The iPhone app accepts pull progress from the configured origin’s main frame. A soft continuous vibration builds with upward travel and stops on pause, reversal or release. Older clients retain selection ticks. Links to other websites open outside the chat. Safari doesn't use the native bridge.

Open `PiRemote.xcodeproj` in Xcode, select the **PiRemote** scheme, and set the app target's user-defined build setting `PI_REMOTE_ORIGIN` to the HTTPS origin of your Pi Remote host. Use the bare origin, never a private login link, token or encryption key. Select your development team under Signing & Capabilities, choose your iPhone (iOS 17 or newer), and run. The bundle identifier is unchanged so it replaces Pull Preview.

Select text in a conversation and tap **Quote** beside **Copy**. The selected passage appears above your reply. In Safari, use **Quote selection** in the composer instead.

On an iPad mini, tap Message, then hold the keyboard key and slide to Split. Check that the whole composer sits above both halves. Dismiss the keyboard and check that the composer returns to the bottom. Tap Message again with Split still selected, then choose Dock and Merge. The composer should stay just above the keyboard in both layouts.

Pair in the app using the code from `/pi-remote`, or paste your private link into the existing login form. The app remembers its own login; it does not read Safari's credentials. If your tunnel address changes, rebuild with the new origin.

For the simulator UI test, start the isolated fixture with `PI_REMOTE_TEST_PORT=8817 node test/browser-server.mjs --native-pull`, run the PiRemote scheme's UI test on an iPhone simulator, then stop the fixture. Debug simulator tests use the loopback fixture, not the configured host. The test opens a session and checks short and full pulls against a disposable session with a simulated Pi worker. Verify the motor on an iPhone: pull slowly, pause, reverse, then release after the ring fills.
