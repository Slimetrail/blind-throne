# Blind Throne — Build 1 spec (single player)
Jeremy go: t3565u, 2026-12-28 5:52 PM ET. Target: Google Play native Android app (Store-Native Build Rule), same signing/packaging pipeline as our other Play titles. Stage 1 = single player vs 3 computer bots. Stage 2 (Build 3 · Version 1) = online family tables: the host's phone deals and runs the bots, and database rules hide hands from the other clients. A technical host could peek, which Jeremy accepted on 2026-12-29 for family tables. Server dealing (Blaze + Cloud Functions) is deferred. Online stays host-authoritative on the free Spark plan.

## Rules (Jeremy's final, Door M-111934)
1. 4 players, 54 cards (52 + 2 jokers). Jokers are named "High" and "Low"; they only LOOK different. Both are wild.
2. Each player is dealt 6, looks at them, then places 3 face down and 3 face up on top. Only the owner has seen the face-down 3, and can never look again. No extra hidden card.
3. Each player then gets a hand of 3.
4. Flip one starter card from the draw pile (17 remain).
5. The player after the dealer must beat the starter.
6. A play must be a strictly higher rank, never equal. Any higher rank works. Multiple cards of the same rank may be played together.
7. Only an ace beats a king. Only a joker beats an ace. A joker RESETS the pile: the next player may play any card on it, or choose to pick up.
8. A player may ALWAYS choose to pick up the pile, even holding a beating card (core strategy, must stay). If you can't beat the top card you must pick up, and the next player leads anything.
9. At the end of every turn, a player with fewer than 3 cards in hand draws back up to 3 from the draw pile while it lasts (play 1, draw 1; play 2, draw 2). Holding 3 or more: no draw. (Jeremy t3591u-t3593u)
10. Once the draw pile is gone: play your hand, then your face-up cards, then flip one face-down card blind.
11. Blind card beats the pile: play passes to the next player. Misses: you pick up the pile and that card joins your hand as a normal hand card, visible only to you.
12. A player is out when hand, face-up and face-down are all gone.
Unconfirmed inference (keep configurable): after a missed blind card joins the hand, the hand is played out before the next blind flip.

Cards are fully randomized like a real shuffle (crypto-quality RNG, no seeding tricks).

## Bots (starting design, tune from playtests)
- Easy: plays any legal card, rarely hoards.
- Medium: hoards sometimes.
- Hard: hoards aces and jokers on purpose, splits sets (e.g. three tens played one at a time to force repeated pickups), tracks played cards. NEVER peeks at hidden cards — fair play only.
- Adaptive learning (TEST BUILDS ONLY until Jeremy decides to ship to Play): bots track Jeremy's habits on-device and adapt.
- Difficulty ladder: if Jeremy beats Hard 3 games in a row, Hard must get tougher. Hard counts as "set" only when the bots beat him 2 of 3 (any bot winning counts).
- Post-game stats screen: winner, pickups per player, bot hoarding moments, key outplays. In test builds the stats are sent to the team for tuning. (Store build: no off-phone stats without a Play data-safety disclosure.)

## Names
No character picking. Player types their own name. AI bots get random normal names. Online (stage 2) shows real player names. A PG-rating filter screens every name.

## Look (art job follows via Aphrodite; build with clean placeholders that swap easily)
Feels like sitting at a card table (poker-table feel, not literally a poker table), visually appealing. 2D cards and table shaded for an almost-3D look. Good-looking animated shuffle. Random seated characters around the table with names above them so it feels like real opponents. A table-board visual that complements the cards. Card faces = normal deck style (kings, aces, clubs, spades). High and Low jokers get a crazy cool custom design.

## Standing rules that apply
- Opens with the official SlimeTrail studio intro (slimetrail-intro-landscape.mp4, SHA-256 846f7022…4e69), centered on #000000 if portrait, flowing straight into the game intro/menu with zero tap gate. Lossless compression.
- Music pauses whenever the app is off screen and resumes on return.
- Tester list includes moondragon330949@aol.com.
- QA under Themis before anything reaches Jeremy; never publish without Jeremy's explicit yes naming the build.

## Art pass (Jeremy t3568u–t3571u, 2026-12-28 6:05–6:08 PM ET)
- ALL art is made in Higgsfield (Jeremy has plenty of Higgsfield credit; never buy credits or change the plan).
- People around the table: anime characters with the look of The Wind Rises art style (soft hand-painted watercolor backgrounds, gentle natural light, warm muted palette, clean expressive anime faces, early-20th-century clothing feel). Original characters only, no copies of film characters. Randomized per game, name above each.
- Also: High and Low jokers (crazy cool, matching style), card back, table and complementary board visual, card faces in normal deck style (kings, aces, clubs, spades).
- Code still handles the almost-3D shading, shuffle animation and layout.
- Show Jeremy a style sample (one character + one joker + table) for his yes before generating the full set.
- Jokers (Jeremy t3572u, 6:10 PM ET): High joker = amazing full-color dragon eating the Earth; Low joker = same art in black and white.
- Card back (Jeremy t3574u/t3575u, 6:11 PM ET): intricate Celtic knot style in red and white.

## Rulings during B1 QA (Game Builder, 2026-12-28 6:44 PM ET)
- Rule 7 clarified: jokers are wild and beat any card, a king included; "only an ace beats a king" applies among normal cards.
- Rule 11 clarified: a blind flip lands face up on the pile and everyone can see it during the reveal. Once a missed card is picked up, it is drawn face up only in the owner's hand. Because the reveal was public, the event ticker may keep naming it until the next event, and bots may remember it the way a real player would (table memory). Bots still never see any card that was never revealed.
- Adaptive learning: build it for internal test builds as the next job after V2 clears QA; it stays off in store builds until Jeremy decides.
- Game end (Jeremy, card 7:32 PM ET, corrected t3584u 7:34 PM ET): the FIRST player out always wins, human or bot, and the game ends immediately. Nobody plays on for other places. Voluntary pickups stay a free choice (t3582u/t3583u); any loop guard uses public information only.
- No collusion (Jeremy t3585u, 2026-12-28 7:34 PM ET): every bot plays only for its own win. No teaming up, no shared information between bots, no coordinated targeting of the human, and no bot sacrificing its own chances to help another bot. QA must verify each bot's decisions depend only on its own view and its own win chance.
- Hard bot (Game Builder ruling, 2026-12-28 8:20 PM ET): Hard must keep its spec behaviors (hoard aces/jokers, split sets, track played cards, live Hard ladder) AND beat Medium; copying Medium's policy does not satisfy the spec.
- Face-up sets (Jeremy t3589u, 2026-12-28 8:47 PM ET, with table photo of face-up 4♠ 4♥ 8♥): when only face-up cards are left, face-up cards of the same rank may be played together as a set (e.g. both 4s at once), same as same-rank sets from the hand. Still must strictly beat the pile. Bots are free to play a face-up pair together or split it (Jeremy t3590u: let them, so they learn); never hard-code either.
- Rule 9 REPLACED (Jeremy t3591u, 2026-12-28 8:53 PM ET): at the end of every turn, a player with fewer than 3 cards in hand draws back up to 3 from the draw pile, while the draw pile lasts. A player holding 3 or more draws nothing. (Old rule "draw 3 only when the hand is empty" is void.) Once the draw pile is gone, rule 10 applies as before.
- Hand + face-up combo (Jeremy t3594u/t3595u, 2026-12-28 9:01-9:05 PM ET): when the draw pile is gone and a player plays the LAST card(s) in their hand, they may add face-up cards of the same rank to that same play (e.g. last hand card 4 + face-up 4, 4 = three 4s). Only allowed when the play empties the hand and the draw pile is empty. The combined play must still strictly beat the pile.
- PG name filter bar (Jeremy t3598u, 2026-12-28 10:08 PM ET): "Do not worry too much about name, I just want to make sure it's not the actual ones." Block the actual bad words (and obvious common spellings); no exhaustive misspelling hunting. Normal names must pass.
- Card selection UI (Jeremy t3599u, 2026-12-28 10:10 PM ET): tap cards to raise/select them, then press Play. Play is enabled only when the raised cards form a legal move; for the combined finish, a matching face-up card auto-raises the remaining hand card(s). Engine errors never crash the UI.
- Combined finish clarified (Jeremy t3601u, 2026-12-28 10:14 PM ET): "last card in your hand" means all remaining hand cards when the draw pile is gone, which may be several of one rank (e.g. hand 3, 3 + face-up 3 = three 3s). UI: matching face-up cards and remaining hand cards auto-raise; the player can tap one down before pressing Play (default kept; Jeremy did not pick forced auto-play).
- Publish-then-fix (Jeremy t3604u, 2026-12-28 10:37 PM ET): "Just publish what you have and we will tweak out the bugs." By card 10:38 PM ET: wait until the Higgsfield art is in. Publishing still needs Jeremy's named yes on the exact build; known non-crash bugs become post-publish Versions.
- Opening order (Jeremy t3617u/t3618u, 2026-12-29 4:48 AM ET): studio intro → castle-battle story intro (pending art) → approved dragon card-flip video as title screen with "BLIND THRONE" over it → menu. No tap gates.
- Title/menu layout (Jeremy t3619u, 4:51 AM ET): "MODE" with Easy / Medium / Hard buttons and "PLAY" with Offline / Online buttons, ordered for best visual result. Mode sets all 3 bots to that level (remembered); Hard ladder applies in Hard mode. Online shows "Coming soon" (disabled) until stage 2. Name field, Rules & Options, Check for update, credits stay.
- Hidden pile below the top play (Jeremy, 2026-12-29 6:53 AM ET): "no one should know what was not beat just that it got beat." Pile contents below the top play are hidden information. Each bot's view holds only the current top play (rank and count) and the pile size — no pile history, no record of which cards anyone picked up, and no counting of buried cards. A player's own pickup becomes their own hand; nobody else knows those cards. Blind-reveal flips (1.85 s face-up show) and face-up cards stay public. Hard's "track played cards" uses only what stays public (top plays as they happen, face-up cards, blind reveals).
- Self-interested voluntary pickups (Jeremy, 2026-12-29 6:56 AM ET): voluntary pickups stay a free choice (t3582u), chosen only when they raise that bot's own chance of going out first — never to set up another bot or target the human.

- Online unlock (Jeremy, 2026-12-29): Host and Join are gated behind a one-time $0.99 non-consumable Google Play Billing product (`online_unlock`). Offline solo stays free. Internal flavor and GitHub Pages (`/docs`) stay unlocked via a build flag; the Store flavor is gated, runs `queryPurchases` at launch, provides a Restore button, and acknowledges purchases.
