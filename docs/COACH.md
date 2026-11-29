# Hand Coach

Play a hand with practice chips or open **Stats → Load demo hands** and choose Jack-four. Select your move on the river and open **Review hand**. Poker Lab calculates the numbers. Gemini selects a follow-up question that fits the decision. On eligible river hands, including the fictional King-eight hand, it can propose a different bet in chips. Poker Lab checks the size and calculates the value of calling against the same assumed range. The coach uses 10 practice chips per big blind, including for imported hands. The source label identifies a fresh model proposal, a saved response or the rule-book coach.

| Source shown in the game | What happened |
| --- | --- |
| Gemini Nano · kept on this device | Chrome used its installed model. |
| Focus details sent to a named cloud model | Firebase AI Logic used the cloud model. You can inspect **What is sent** before choosing to send one decision from the practice table or an imported hand. |
| Rule-book coach · no AI | The app selected a question using local rules. |

To check Nano, open the game with `?nano-check` and choose **Run five hands**. Each fictional hand gets a record with its response source and timing. **Download JSON** saves the results. Chrome's model availability depends on the computer and profile. [Chrome requirements](https://developer.chrome.com/docs/ai/get-started)

## Verified in release 1.2.1

Chrome Stable 158.0.8127.37 on a physical Mac ran the same five fictional hands on localhost and on the public site. Each tab went offline after warm-up. All five answers on each origin came fresh from Gemini Nano, with zero network requests during generation. Median and p95 times were 1.731 s and 2.061 s locally, and 1.657 s and 1.740 s on the public site. In a separate fresh Chrome profile the model was unavailable before the test, even with the component files present. That profile made zero generation calls. [Five local answers](verification/nano-localhost-1.2.1.json) · [Five public answers](verification/nano-public-1.2.1.json)

On the public site Nano proposed 100 chips for King-eight, 150 for Queen-four and 100 for Jack-three. The raw and displayed amounts matched on all three. Against each exercise's stated range, calling at those prices lost an estimated 51, 103.5 and 21.6 chips respectively. All three examples favored folding. These observations verify the source of the price and its arithmetic. Improvement in a player's decisions remains unmeasured.

On November 29, 2026, two signed-out Chrome Dev 160.0.8171.0 sessions opened fictional hands on the public site. Each sent zero generation requests before consent, one after the player chose to send the hand, and zero on refresh. For King-eight in the regular profile, the coach showed a 150-chip bet. For Jack-four in a fresh off-the-record context, Gemini chose a call-price question. Both displayed the source **Focus details sent to gemini-3.5-flash-lite**. In a separate hand played at the R16 Open table, choosing **Review hand** without cloud consent displayed **Rule-book coach · no AI** with zero generation attempts. [Cloud, cache, table and privacy checks](verification/hosted-cloud-and-table-1.2.1.json)

## Verified in release 1.2.0

On November 29, 2026, Chrome Stable 158.0.8127.37 ran the same five fictional hands on the public site and on a clean local build. After warm-up, the tab went offline. On each origin, all five answers came fresh from the device, passed verification and made zero network requests. Public median and p95 model times were 1.927 s and 2.109 s. Local times were 1.866 s and 1.935 s. [Public Nano record](verification/nano-public-1.2.0.json) · [Local Nano record](verification/nano-localhost-1.2.0.json)

| River hand | Amount proposed by Nano on the public site | Estimated value of calling there, compared with folding | Amount proposed on localhost |
| --- | ---: | ---: | ---: |
| King-eight | 100 | −51 chips | 221 |
| Queen-four | 100 | −63.5 chips | 140 |
| Jack-three | 100 | −21.6 chips | 100 |

The raw reply, accepted bet and displayed bet matched on all three eligible hands on each origin. The public run picked the same 100-chip price three times. All six generated examples favored folding against their stated ranges. This sample shows that Gemini supplied legal bets and the app graded them correctly. It gives limited evidence of variety. An independent arithmetic check of 434,981 safe bet sizes and 47,498 boundary and malformed inputs agreed with the application. These checks measure calculation correctness. Player learning remains unmeasured. [Arithmetic check and assumptions](verification/river-price-arithmetic-1.2.0.md)

On the public site in Chrome Dev 160.0.8171.0, a new signed-out regular profile opened King-eight. There were zero model requests before the player clicked to send the summary, and one successful request to Gemini 3.5 Flash Lite afterward. The interface attributed a 150-chip bet to Gemini. Reloading showed the saved bet and made zero new model requests. In a fresh off-the-record test context, Jack-four followed the same consent and cache pattern for a call-price question. The check retained the visible lesson and HTTP status. [Cloud and cache results](verification/hosted-cloud-1.2.0.json)

A separate test played a full synthetic hand at the ordinary R16 table with Nano unavailable. Release 1.1.0 attempted one cloud request without a send click. The monitor intercepted it before transmission. Release 1.2.0 made zero model requests on the same path. Opening **Review hand** in a separate 1.2.0 test displayed the rule-book coach and **What is sent**, with zero model requests. Normal app initialization was allowed in these tests. [Table consent regression](verification/table-consent-1.2.0.json)

## Verified in release 1.1.0

On November 29, 2026, the public demo and a clean localhost copy served the same game. After a separate warm-up in Chrome Stable 158.0.8127.37, each tab went offline for the same five fictional hands. Both runs produced five fresh, verified device answers with zero network requests, zero cloud answers and zero rule-book fallbacks. Public model time was 1.861 s at the median and 1.876 s at p95. Local time was 1.851 s and 1.925 s. [Public device results](verification/nano-public-1.1.0.json) · [Local device results](verification/nano-localhost-1.1.0.json)

On the public demo, Nano selected a different river bet size exercise on all three eligible hands. Local arithmetic favored calling 32 chips with King-eight, folding to 23 with Queen-four, and calling 60 with Jack-three, assuming the opponent range stayed fixed. On localhost, Nano selected that exercise for Jack-three. The samples establish which question the model chose and what the game displayed. Player learning was not measured. [Exercise and assumptions](RIVER_PRICE.md)

In Chrome Dev 160.0.8171.0, a returning regular profile displayed a saved Jack-four lesson with zero model calls. A new regular profile and a fresh Incognito context each made zero calls before consent and one successful request to Gemini 3.5 Flash Lite after consent. All three runs used the same fictional hand. [Cloud and saved-response records](verification/hosted-cloud-1.1.0.json)

In a separate browser test, a simulated authorization error showed the rule-book coach and a manual retry. The app made a second attempt only after the tester chose **Send hand details again**. Both attempts were intercepted locally. [Simulated error and retry](verification/coach-error-1.1.0.json)

## Verified in release 1.0.1

On November 28, 2026, the Jack-four hand was opened in Chrome Dev 160.0.8171.0. On both the public site and a configured local checkout, zero model requests were sent before consent. Each sent one request to Gemini 3.5 Flash Lite after consent.

| Where | Observed result |
| --- | --- |
| Public demo, Chrome Stable 158.0.8127.37 with Nano installed | After warm-up, the tab went offline. All five hands received a fresh device answer that passed the app's checks. The tab made zero network requests. On three hands the model selected a different question from the default. Median inference time was 1.70 s. [Five device results](verification/nano-public-1.0.1.json) |
| Clean localhost build, same Chrome Stable | All five hands received a fresh, accepted Nano answer while the tab was offline. The tab made zero network requests. Two selections differed from the default. [Five local results](verification/nano-localhost-1.0.1.json) |
| Public demo, regular signed-out Chrome Dev | Gemini selected the break-even call-price question in 0.9 s. The app verified the selection. [Public test](verification/hosted-cloud-1.0.1.json) |
| Public demo, Chrome Dev Incognito | App Check returned HTTP 200. After consent, Gemini answered in 2.7 s and the app accepted its selection. [Incognito test](verification/hosted-cloud-1.0.1.json) |
| Configured localhost, Chrome Dev | App Check and the model request both returned HTTP 200. The app accepted the question. [Local test](verification/localhost-cloud-1.0.1.json) |
| Clean localhost without cloud configuration or a ready Nano model | The app displayed the rule-book coach and identified the missing cloud configuration. |

A fresh isolated Chrome Dev profile also received a 403 from App Check on the public site. The local game remained playable. These checks measure routing, privacy and validation of a model-selected question. Improvement in a player's poker skill was not measured.

## Firebase configuration

A clone runs without credentials. Chrome can use an installed Nano model on localhost. To try the cloud locally, register your own Firebase web app and a private App Check development token. Copy `.env.example` to `.env.local` in the repository root, fill in your web app settings and registered token, then run `pnpm dev`. The production build excludes development tokens. [Local development provider](https://firebase.google.com/docs/app-check/web/debug-provider) · [Firebase hybrid inference](https://firebase.google.com/docs/ai-logic/hybrid/web/get-started) · [App Check for web](https://firebase.google.com/docs/app-check/web/recaptcha-enterprise-provider)

In the hosted demo, the browser reads the Firebase web configuration at `/__/firebase/init.json`. The host supplies the **public** reCAPTCHA Enterprise site identifier in the `X-Poker-AppCheck-Site` response header on `/index.html`. Cloud requests still require an App Check token. This lets the repository and the demo use identical game files. Deployments on another Firebase project can set `VITE_FIREBASE_PROJECT_ID` to its project ID at build time.

For your own deployment, select your site in `firebase.json`. On that site's Hosting configuration, add a header rule for `/index.html` named `X-Poker-AppCheck-Site` with the public Enterprise site identifier for your registered Firebase web app. Authorize that exact host in reCAPTCHA Enterprise and register the provider in App Check. The production build rejects a bundled Firebase API key or App Check debug token. [Firebase Hosting response headers](https://firebase.google.com/docs/hosting/full-config#headers)
