# Hand Coach

Play a hand with practice chips or open **Stats → Load demo hands** and choose Jack-four. Select your move on the river and open **Review hand**. Poker Lab calculates the numbers. Gemini selects a follow-up question that fits the decision. On eligible river hands, including the fictional King-eight hand, it can propose a different bet in chips. Poker Lab checks the size and calculates the value of calling against the same assumed range. The coach uses 10 practice chips per big blind, including for imported hands. The source label identifies a fresh model proposal, a saved response or the rule-book coach.

| Source shown in the game | What happened |
| --- | --- |
| Gemini Nano · kept on this device | Chrome used its installed model. |
| Focus details sent to a named cloud model | Firebase AI Logic used the cloud model. You can inspect **What is sent** before choosing to send one decision from the practice table or an imported hand. |
| Rule-book coach · no AI | The app selected a question using local rules. |

To check Nano, open the game with `?nano-check` and choose **Run five hands**. Each fictional hand gets a record with its response source and timing. **Download JSON** saves the results. Chrome's model availability depends on the computer and profile. [Chrome requirements](https://developer.chrome.com/docs/ai/get-started)

## Previous device and cloud checks

In release 1.2.1, Chrome Stable 158.0.8127.37 on a physical Mac returned five fresh Gemini Nano answers on localhost and five on the public site. The profile had its model installed. After warm-up each tab went offline and made zero network requests during generation. The five hands were fictional. [Local records](verification/nano-localhost-1.2.1.json) · [Public records](verification/nano-public-1.2.1.json)

In separate signed-out Chrome Dev sessions on the same release, the cloud coach made zero generation requests before consent, one after consent and zero when reloading the saved answer. Reviewing a completed table hand without cloud consent used the rule-book coach. These are checks of the answer source and consent flow. [Cloud and cache records](https://github.com/Graphite-M/poker-lab-open/blob/91f1a44f3843a23dd8161c1fecdc88ddd4dadad3/docs/verification/hosted-cloud-and-table-1.2.1.json)

## Firebase configuration

A clone runs without credentials. Chrome can use an installed Nano model on localhost. To try the cloud locally, register your own Firebase web app and a private App Check development token. Copy `.env.example` to `.env.local` in the repository root, fill in your web app settings and registered token, then run `pnpm dev`. The production build excludes development tokens. [Local development provider](https://firebase.google.com/docs/app-check/web/debug-provider) · [Firebase hybrid inference](https://firebase.google.com/docs/ai-logic/hybrid/web/get-started) · [App Check for web](https://firebase.google.com/docs/app-check/web/recaptcha-enterprise-provider)

In the hosted demo, the browser reads the Firebase web configuration at `/__/firebase/init.json`. The host supplies the **public** reCAPTCHA Enterprise site identifier in the `X-Poker-AppCheck-Site` response header on `/index.html`. Cloud requests still require an App Check token. This lets the repository and the demo use identical game files. Deployments on another Firebase project can set `VITE_FIREBASE_PROJECT_ID` to its project ID at build time.

For your own deployment, select your site in `firebase.json`. On that site's Hosting configuration, add a header rule for `/index.html` named `X-Poker-AppCheck-Site` with the public Enterprise site identifier for your registered Firebase web app. Authorize that exact host in reCAPTCHA Enterprise and register the provider in App Check. The production build rejects a bundled Firebase API key or App Check debug token. [Firebase Hosting response headers](https://firebase.google.com/docs/hosting/full-config#headers)
