# Hand Coach

Play a hand with practice chips or open **Stats → Load demo hands** and choose Jack-four. Select your move on the river and open **Review hand**. Poker Lab calculates the numbers. Gemini selects a follow-up question that fits the decision. The app checks that choice, displays the source and scores your answer.

| Source shown in the game | What happened |
| --- | --- |
| Gemini Nano · kept on this device | Chrome used its installed model. |
| Focus details sent to a named cloud model | Firebase AI Logic used the cloud model. On imported hands you can inspect **What is sent** before choosing to send a single decision. |
| Rule-book coach · no AI | The app selected a question using local rules. |

To check Nano, open the game with `?nano-check` and choose **Run five hands**. Each fictional hand gets a record with its response source and timing. **Download JSON** saves the results. Chrome's model availability depends on the computer and profile. [Chrome requirements](https://developer.chrome.com/docs/ai/get-started)

## Firebase configuration

A clone runs without credentials. Chrome can use an installed Nano model on localhost. To use the cloud locally, connect your own Firebase web app using the settings in `.env.example` and register a private development token with Firebase App Check for your web app. Store the token only in your local development configuration. A fresh, unregistered browser is expected to be rejected by App Check. [Local development provider](https://firebase.google.com/docs/app-check/web/debug-provider) Keep credentials outside version control. [Firebase hybrid inference](https://firebase.google.com/docs/ai-logic/hybrid/web/get-started) · [App Check for web](https://firebase.google.com/docs/app-check/web/recaptcha-enterprise-provider)

In the hosted demo, the browser reads the Firebase web configuration at `/__/firebase/init.json`. The host supplies the **public** reCAPTCHA Enterprise site identifier in the `X-Poker-AppCheck-Site` response header on `/index.html`. Cloud requests still require an App Check token. This lets the repository and the demo use identical game files. Deployments on another Firebase project can set `VITE_FIREBASE_PROJECT_ID` to its project ID at build time.

For your own deployment, select your site in `firebase.json`. On that site's Hosting configuration, add a header rule for `/index.html` named `X-Poker-AppCheck-Site` with the public Enterprise site identifier for your registered Firebase web app. Authorize that exact host in reCAPTCHA Enterprise and register the provider in App Check. The production build rejects a bundled Firebase API key or App Check debug token. [Firebase Hosting response headers](https://firebase.google.com/docs/hosting/full-config#headers)
