# Voice Coach

A free singing practice for beginners, by **Data Science with Isa**. It is a few web pages: nothing to install, and no account.

**Open it:** [https://isajafari1989.github.io/Data-Science-With-Isa/voice-coach/](https://isajafari1989.github.io/Data-Science-With-Isa/voice-coach/)

On a phone, use that https link. Phone browsers only allow the microphone on a secure page. On an iPhone, tap **Turn on microphone** once. Safari will not start sound until you do.

## What it does

The home screen has three doors: **Today's routine**, **Range test**, and **Progress**.

- **Microphone.** Live note name, how many cents sharp or flat, and a scrolling pitch line. Silence and quiet hum are ignored, so a guitar in the room is not read as a note unless it is as loud as your voice. The detector is tuned for low male voices, down to about D2.
- **Range test.** Hold your lowest easy note, then your highest. A lighter high voice and a long hold are optional. A note counts only after it sits still for about a second, so cracks and slides are thrown out. You can repeat a step. The result keeps the best extreme and the median.
- **Results.** Lowest and highest steady notes, chest and head voice apart, the comfortable middle, and a cautious voice-type guess (bass, baritone, tenor, or a border between them). A piano shows the range. Guitar suggestions use the open chords G, C, D, Em, Am, A, and E, plus Dm. A capo only moves a song up. If a song feels too high, pick a lower key.
- **Today's routine.** About 12 minutes. Breathing, humming, lip trill or straw (a straw in water is described), tongue trill, Vocal Function Exercises placed in your easy range, 5-note scales, pitch matching, a light mix, a held note, and a descending cool-down. Each exercise plays a guide tone and shows your pitch against the target.
- **Progress.** Every range test and practice day is listed with the date, time, exercises, notes, accuracy, and effort. There is a streak, a calendar, and charts. The routine gets one semitone wider only after two easy, in-tune days, and it gets smaller if a day felt hard or strained.

At the end of a practice you rate effort from 1 (very easy) to 5 (strained). That rating is what tomorrow listens to.

The **EN / فا** switch turns the page into Persian and right-to-left.

## Voice care

Stop if singing hurts, scratches, or your voice turns hoarse. Drink water. Warm up before songs. If hoarseness lasts more than two weeks, rest and see an ear, nose, and throat doctor or a speech-language pathologist. This page is practice, not medical care. The references below include the ENT guideline on when a hoarse voice should be examined.

## Privacy

Pitch detection, the routine, and your history all run in the browser. History is stored in `localStorage` on this device only. Nothing is uploaded. There is no account and no paid API.

Export a JSON backup from Progress if you change phones or browsers, and import it there. Merge adds the file to what is already saved. Replace swaps the whole history.

## Tests

From this folder, with Node 18 or newer:

```
node --test
```

Pitch tests feed sine and sawtooth tones from 80 Hz to 700 Hz and expect the right note within ±10 cents. Range tests check stable holds, cracks, voice-type estimates, and guitar keys. Routine tests check the exercise list, the 10–15 minute length, and the rule that range grows only after easy days.

## Where the exercises come from

The daily practice follows published voice science and motor-learning research. It is not a set of folk tips. Estill Voice Training and Speech Level Singing are teaching traditions that talk about connecting chest and head. The siren and the “ng” / “goo” mix are the simple version of that idea. The citations below are the research, not those brands.

Short notes inside the app point at these sources:

- **Semi-occluded vocal tract (hum, lip trill, tongue trill, straw, straw in water).** A small mouth opening raises pressure above the vocal folds and lets them vibrate with less collision. Titze (2006) modeled lip trills, tongue trills, humming, and phonation into tubes or straws. Titze (2018) summarizes the benefits, including lower phonation-threshold pressure and easier register transitions, and discusses straw diameter and a straw ended in water.
- **Vocal Function Exercises.** The four drills are a long easy /i/, an upward glide, a downward glide, and slow steps on “ol”, with the pitches placed in the singer’s easy range rather than on one fixed high note. Stemple, Lee, D’Amico, and Pickup (1994) found changes in phonation time and frequency range in adults with normal voices. Angadi, Croake, and Stemple (2019) reviewed later studies and found moderate to strong evidence, and no reported adverse voice outcomes.
- **Breath.** Instructions ask for a low, wide rib breath and a steady outflow, not a pushed belly or lifted shoulders. Sundberg (1987, 1992) describes singing breath as control of subglottal pressure by the rib cage and the diaphragm together.
- **Chest, head, and the passaggio.** In male voices the shift shows up in how the vocal tract resonates, not only in pushing harder (Neumann, Schunda, Hoth, and Euler, 2005). The mix exercise stays gentle and, on an ordinary day, inside the comfortable range.
- **Short, varied practice and fading feedback.** Schema theory treats variable practice as how a skill generalizes (Schmidt, 1975). Maas and colleagues (2008), including Schmidt, review the same ideas for speech: frequent immediate feedback helps acquisition, and reduced feedback helps retention. Maryn, De Bodt, and Van Cauwenberge (2006) reviewed biofeedback for voice and found it often helped, with the caution that the studies were small and uneven.
- **Water and hoarseness.** Systemic dehydration can raise the pressure needed to start the voice (Verdolini et al., 2002). The American Academy of Otolaryngology–Head and Neck Surgery guideline says the larynx should be examined if hoarseness has not improved within 4 weeks, and sooner if a serious cause is suspected (Stachler et al., 2018). The app’s own rule is stricter: rest, and get checked, if hoarseness lasts more than two weeks.
- **Pitch.** Fundamental frequency uses the YIN algorithm (de Cheveigné and Kawahara, 2002), plus a loudness gate.

Voice type is only a rough bucket from pitch range: about E2–E4 for bass, G2–G4 for baritone, and C3–C5 for tenor, with the borders labeled when the fit is close. A range of one octave or less is marked as an early guess. Tone color and where the voice likes to sit are not measured here. It is not a diagnosis.

## References

Angadi, V., Croake, D., & Stemple, J. (2019). Effects of vocal function exercises: A systematic review. *Journal of Voice, 33*(1), 124.e13–124.e34. https://doi.org/10.1016/j.jvoice.2017.08.031

de Cheveigné, A., & Kawahara, H. (2002). YIN, a fundamental frequency estimator for speech and music. *The Journal of the Acoustical Society of America, 111*(4), 1917–1930. https://doi.org/10.1121/1.1458024

Maas, E., Robin, D. A., Austermann Hula, S. N., Freedman, S. E., Wulf, G., Ballard, K. J., & Schmidt, R. A. (2008). Principles of motor learning in treatment of motor speech disorders. *American Journal of Speech-Language Pathology, 17*(3), 277–298. https://doi.org/10.1044/1058-0360(2008/025)

Maryn, Y., De Bodt, M., & Van Cauwenberge, P. (2006). Effects of biofeedback in phonatory disorders and phonatory performance: A systematic literature review. *Applied Psychophysiology and Biofeedback, 31*(1), 65–83. https://doi.org/10.1007/s10484-006-9005-7

Neumann, K., Schunda, P., Hoth, S., & Euler, H. A. (2005). The interplay between glottis and vocal tract during the male passaggio. *Folia Phoniatrica et Logopaedica, 57*(5–6), 308–327. https://doi.org/10.1159/000087084

Schmidt, R. A. (1975). A schema theory of discrete motor skill learning. *Psychological Review, 82*(4), 225–260. https://doi.org/10.1037/h0076770

Stachler, R. J., Francis, D. O., Schwartz, S. R., Damask, C. C., Digoy, G. P., Krouse, H. J., McCoy, S. J., Ouellette, D. R., Patel, R. R., Reavis, C. W., Smith, L. J., Smith, M., Strode, S. W., Woo, P., & Nnacheta, L. C. (2018). Clinical practice guideline: Hoarseness (dysphonia) (update). *Otolaryngology–Head and Neck Surgery, 158*(1 suppl), S1–S42. https://doi.org/10.1177/0194599817751030

Stemple, J. C., Lee, L., D’Amico, B., & Pickup, B. (1994). Efficacy of vocal function exercises as a method of improving voice production. *Journal of Voice, 8*(3), 271–278. https://doi.org/10.1016/S0892-1997(05)80299-1

Sundberg, J. (1987). *The science of the singing voice*. Northern Illinois University Press.

Sundberg, J. (1992). Breathing behavior during singing. *STL-QPSR, 33*(1), 49–64.

Titze, I. R. (2006). Voice training and therapy with a semi-occluded vocal tract: Rationale and scientific underpinnings. *Journal of Speech, Language, and Hearing Research, 49*(2), 448–459. https://doi.org/10.1044/1092-4388(2006/035)

Titze, I. R. (2018). Major benefits of semi-occluded vocal tract exercises. *Journal of Singing, 74*(3), 311–312.

Verdolini, K., Min, Y., Titze, I. R., Lemke, J., Brown, K., van Mersbergen, M., Jiang, J., & Fisher, K. (2002). Biological mechanisms underlying voice changes due to dehydration. *Journal of Speech, Language, and Hearing Research, 45*(2), 268–281. https://doi.org/10.1044/1092-4388(2002/021)
