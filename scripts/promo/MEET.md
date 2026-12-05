# "Meet Kiwiti": promo v1 storyboard

1920x1080, 30 fps, 44 s. Rendered by `meet` in `scripts/promo/meet.ts`. Bird sound effects are included; music is added by hand.
The look combines three styles:
- **Apple:** warm white space, one idea per shot, big word-by-word type.
- **Duolingo:** the character leads, with squash, stretch and comic timing.
- **ChatGPT:** calm neutral cards and a gliding cursor.

Every shot opens on motion within 0.3 s, and there are no static holds before the end card. Each line of type is under 8 words, so it can be read in time.

| Time | Shot | On screen | Why it's there |
|---|---|---|---|
| 0.0–0.6 | Drop | Empty warm white. Kiwiti falls in from the top, squashes on landing, and chirps. | Motion and a face in the first half-second stop the scroll. |
| 0.6–2.4 | Hello | He settles, blinks, tilts his head, then a "Hi!" bubble appears. | Eye contact: the viewer is greeted, not sold to. |
| 2.4–5.0 | Title | He glides left. **Meet / Kiwiti.** rises word by word, then the line "The tiny desk buddy who lives on your screen." | Answers "what is this?" by 3.5 s. |
| 5.0–6.2 | Desktop | A soft wallpaper, a notes window, and Kiwiti on its edge. The cursor glides in on a curve and slows as it reaches him. | Shows where he lives: on top of your real work. |
| 6.2–7.6 | Pet | The cursor pats his head three times. Hearts rise, his eyes go happy and his feathers fluff. "Hehe!" | The cute payoff: you can touch him. |
| 7.6–9.3 | Pick up | Press and drag: he dangles, flaps and swings with the motion, says "Wheee!", is dropped on the window corner and bounces. | Shows he's physical and alive. Caption: **Pet him. Pick him up.** |
| 9.3–10.0 | Beat | He looks at the camera, pleased. The cursor leaves. | A breath before the fast section. |
| 10.0–12.7 | Outfits | Center stage on his perch. A new look every 0.55 s, each with a pop and a sparkle: grad cap, headphones, glasses, straw hat, nightcap. A name chip changes under him. **Dress him up.** | The fastest-cutting part, so retention peaks here. |
| 12.7–14.9 | Colours | Blue, Lutino, Violet, Turquoise, each faster than the last. | The speed-up builds to the reveal. |
| 14.9–16.5 | Supporter looks | **Golden** (gold glow and perch), then **Diamond** (prism glow and crown). The headline becomes **Go golden. Go diamond.** | Desire: the looks you can unlock. |
| 16.5–20.4 | Focus | He reads, turning pages. A 25:00 timer runs down, and the sunflower in the pot grows one stage at a time. **Study with him.** | The core use, in one image. |
| 20.4–22.5 | Bloom | "Done!" The flower opens, he dances with sparkles, and the headline becomes **Focus grows a flower.** | A reward loop the viewer can feel. |
| 22.5–28.0 | Toolbox | Six calm cards rise in a grid: Tasks and focus timer, Flashcards, Reader and library, Dictionary, Medical calculators, Prayer times and weather. The cursor hovers each in turn, and each lifts. Kiwiti sits on a card and hops when the cursor reaches him. **Everything for study. On your desk.** | Breadth without a wall of text. |
| 28.0–33.0 | Moods | Three stages, played one after another. *Snack*: he eats an apple and goes round ("So full..."). *Gym*: he gets buff and flexes. *Nap*: he fluffs up and Z's float off. **He has a life too.** | The comedy beat, and the reason to share it. |
| 33.0–37.0 | Promise | Black, white type line by line: **No accounts. No ads. No AI.**, then in green **Your stuff stays on your computer.** | The trust close, Apple style. |
| 37.0–44.0 | End card | White, Kiwiti on his perch waving, "See you on your desk!", the **Kiwiti** wordmark, "Free for Windows" and omarmogh.github.io/kiwi. | The call to action, held for the music to land. |

**Cursor rules**
- Every move is an eased curve: cubic in-out, with a slight arc.
- It never moves while nothing is happening.
- It stops on its target before acting.
- A green ring marks each click.

**Music cues (for you to add)**
- Soft build: 0–10 s.
- Beat drop: 10.0 s, when the outfits start. A cut every 0.55 s matches about 109 BPM in eighths, or 218 BPM.
- Bigger lift: 14.9 s, Golden.
- Pull back: 33 s, the promise.
- Resolve: 37 s.

**Voiceover:** none in v1. Offline voices sound robotic and would cheapen it; the on-screen type carries the story. If you want one, record about 6 lines over the headlines.
