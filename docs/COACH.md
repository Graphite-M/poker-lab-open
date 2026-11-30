# Hand Coach

Play a hand with practice chips or open **Stats → Load demo hands** and choose Jack-four. Select your move on the river and open **Review hand**. Poker Lab calculates the numbers. Gemini selects a follow-up question that fits the decision. On eligible river hands, including the fictional King-eight hand, it can propose a different bet in chips. Poker Lab checks the size and calculates the value of calling against the same assumed range. The coach uses 10 practice chips per big blind, including for imported hands. The source label identifies a fresh model proposal, a saved response or the rule-book coach.

| Source shown in the game | What happened |
| --- | --- |
| Gemini Nano · kept on this device | Chrome used its installed model. |
| Focus details sent to a named cloud model | Firebase AI Logic used the cloud model. You can inspect **What is sent** before choosing to send one decision from the practice table or an imported hand. |
| Rule-book coach · no AI | The app selected a question using local rules. |

To check Nano, open the game with `?nano-check` and choose **Run five hands**. Each fictional hand gets a record with its response source and timing. **Download JSON** saves the results. Chrome's model availability depends on the computer and profile. [Chrome requirements](https://developer.chrome.com/docs/ai/get-started)

To check the cloud with a fictional hand, open **Stats → Load demo hands**, choose the first **King-eight, different suits**, and open **Review hand**. If the app offers cloud review, expand **What is sent** before selecting **Send hand details to the cloud**. The review shows the model name when the cloud supplies the answer.

## Study plans

In a fresh browser profile, open **Stats → Load demo hands**. Under **Session Review**, expand **Totals sent to the cloud** to see what the coach can receive for the 24 fictional hands. Choose **Get a study plan**. The source label identifies the model or the rule-book coach. A separate status tells you whether the plan was saved.

**0 answers** means the player has yet to answer a practice question for that topic. Accuracy is still unknown. For a topic with previous answers, the app checks a claimed score against that topic’s practice record. [Session data and storage](../README.md#privacy-and-licensing)

## Checks on the public 1.4.2 demo

On November 30, 2026, we tested the 24 demo hands with no previous practice answers in a new, signed-out Chrome Dev 160.0.8171.0 profile for each version. On each run the browser sent zero generation requests before **Get a study plan** and one after the click. Both times `gemini-3.5-flash-lite` answered. Version 1.4.1 rejected “0 answers” and saved a rule-book plan. Version 1.4.2 accepted the phrase in all three steps and saved the model’s plan. The controlled check also rejected “0 of 0 answers right”, “3 of 3 answers right” and “0% correct” for a topic with no attempts. [Read the plan and compare both runs](verification/study-plan-1.4.2.json)

In a separate 1.4.2 device check, Chrome Stable 158.0.8127.37 reported that Nano was unavailable in the test profile. We brought the dedicated window to the foreground and clicked **Warm up**. Chrome still reported `unavailable`. The batch generated zero answers. The five accepted offline answers below belong to the earlier 1.4.1 run. [Device availability record](verification/nano-public-1.4.2.json)

## Checks on the public 1.4.1 demo

On November 30, 2026, the five synthetic hands ran on a Mac in a separate Chrome Stable 158.0.8127.37 profile with Gemini Nano already installed. After the app loaded and the model warmed up, only the test tab went offline. Poker Lab accepted five fresh device answers. The tab made zero network requests during the batch. Median model-call time was 1.75 seconds, with a slowest call of 3.405 seconds. [Run the five hands](https://poker-lab-hackathon.web.app/?nano-check)

On King-eight, Nano proposed a 140-chip river bet in place of the recorded 220. Poker Lab kept the pot before the bet at 290 chips and the estimated showdown share at 10%. It calculated the value of calling as 83 chips below folding against that fixed range.

Two signed-out Chrome Dev 160.0.8171.0 sessions reviewed the same fictional King-eight decision. Neither made a generation request before consent. In a regular profile, App Check succeeded and the cloud returned one answer after the player clicked **Send hand details to the cloud**. The game credited `gemini-3.5-flash-lite` with a 150-chip bet. After a reload, reopening the same hand showed the saved 150-chip suggestion and made zero additional generation requests. In an isolated automated context, App Check returned HTTP 403 and the single model request returned HTTP 401. Poker Lab displayed **Rule-book coach · no AI**. [Device, cloud and rule-book results](verification/coach-public-1.4.1.json)

## Earlier checks on 1.2.1

In release 1.2.1, Chrome Stable 158.0.8127.37 on a physical Mac returned five fresh Gemini Nano answers on localhost and five on the public site. The profile had its model installed. After warm-up each tab went offline and made zero network requests during generation. The five hands were fictional. [Local records](verification/nano-localhost-1.2.1.json) · [Public records](verification/nano-public-1.2.1.json)

In separate signed-out Chrome Dev sessions on the same release, the cloud coach made zero generation requests before consent, one after consent and zero when reloading the saved answer. Reviewing a completed table hand without cloud consent used the rule-book coach. These are checks of the answer source and consent flow. [Cloud and cache records](verification/hosted-cloud-and-table-1.2.1.json)

## Firebase configuration

A clone runs without credentials. Chrome can use an installed Nano model on localhost. To try the cloud locally, register your own Firebase web app and a private App Check development token. Copy `.env.example` to `.env.local` in the repository root, fill in your web app settings and registered token, then run `pnpm dev`. The production build excludes development tokens. [Local development provider](https://firebase.google.com/docs/app-check/web/debug-provider) · [Firebase hybrid inference](https://firebase.google.com/docs/ai-logic/hybrid/web/get-started) · [App Check for web](https://firebase.google.com/docs/app-check/web/recaptcha-enterprise-provider)

In the hosted demo, the browser reads the Firebase web configuration at `/__/firebase/init.json`. The host supplies the **public** reCAPTCHA Enterprise site identifier in the `X-Poker-AppCheck-Site` response header on `/index.html`. Cloud requests still require an App Check token. This lets the repository and the demo use identical game files. Deployments on another Firebase project can set `VITE_FIREBASE_PROJECT_ID` to its project ID at build time.

For your own deployment, select your site in `firebase.json`. On that site's Hosting configuration, add a header rule for `/index.html` named `X-Poker-AppCheck-Site` with the public Enterprise site identifier for your registered Firebase web app. Authorize that exact host in reCAPTCHA Enterprise and register the provider in App Check. The production build rejects a bundled Firebase API key or App Check debug token. [Firebase Hosting response headers](https://firebase.google.com/docs/hosting/full-config#headers)
