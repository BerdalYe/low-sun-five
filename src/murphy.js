// Low Sun : les répliques de Murphy, l'IA de bord, en plus de celles déjà enregistrées (sons/sons.json).
// Chaque réplique a un fichier prévu (f) : tant qu'il n'existe pas dans sons/voix et n'est pas listé dans sons.json,
// elle passe en sous-titre seul, avec le carillon. Pour la faire dire à voix haute : enregistrer le fichier, l'ajouter à sons.json.
// Les catégories reprennent celles de sons.json (debut, choc_fort…) et en ajoutent pour les nouveaux modes.

const L = (cat, textes) => textes.map((t, i) => ({ f: `voix/${cat}_n${i + 1}.mp3`, t }));

export const LIGNES = {
  debut: L('debut', [
    "Murphy online. Seatbelt on. Not that it's ever helped you.",
    "Welcome back. I've updated my will.",
    "Ah, the driver. My least favorite part of the car.",
    "Murphy here. Please keep your hands inside the vehicle and your ego outside it.",
  ]),
  vitesse: L('vitesse', [
    "The speedometer just asked me for a hug.",
    "If we go any faster we'll arrive yesterday.",
    "Wind noise, engine noise, and the sound of my circuits praying.",
    "Speed limit? You read that sign as a high score.",
  ]),
  choc_leger: L('choc_leger', [
    "Tap. Like a woodpecker with a death wish.",
    "That was a car. You'll meet more of them.",
    "Gentle. Almost polite. Still a crime.",
    "Bumper cars is a different game. Different park, even.",
    "You kissed him. He did not consent.",
    "I felt that in my motherboard.",
  ]),
  choc_fort: L('choc_fort', [
    "That noise? That was the warranty leaving.",
    "Somewhere, a mechanic just bought a boat.",
    "Excellent. The airbag finally has a purpose in life.",
    "I'm adding that one to my nightmares. Top three.",
    "You didn't hit him. You re-arranged him.",
    "And that's why the other drivers have lawyers on speed dial.",
  ]),
  tonneau: L('tonneau', [
    "Up is down, down is up, and you are still wrong.",
    "Gravity called. It wants to file a complaint.",
    "Nice spin. The judges give it a hospital visit.",
    "We are upside down. I'd like to speak to a manager.",
  ]),
  carambolage: L('carambolage', [
    "Look at that. A whole family of wrecks.",
    "You've invented a new kind of traffic. It's called 'no traffic'.",
    "Four cars, one idiot. The math checks out.",
    "This isn't a pile-up. It's a monument.",
  ]),
  remise: L('remise', [
    "Here's another one. Please return it in fewer pieces.",
    "The dealership sent this one with a note. It just says 'why'.",
    "Brand new. Smells like hope. Won't last.",
    "Reset. Let's pretend the last one never happened. I'll try.",
    "Another car. I've stopped naming them.",
  ]),
  record: L('record', [
    "New record. I'm legally required to say congratulations.",
    "Best run ever. The city's insurance premium just doubled.",
    "Top score. Somewhere a trophy weeps.",
    "A personal best. Personally, I'm terrified.",
  ]),
  frole: L('frole', [
    "Oh, you can thread a needle. With a car. At sunset.",
    "That paint was this close to being his paint.",
    "Nice pass. I didn't breathe. I don't breathe, but still.",
    "You left two centimeters. Generous.",
    "Smooth. Annoyingly smooth.",
  ]),
  calme: L('calme', [
    "The ocean is lovely tonight. Unlike your lane discipline.",
    "Fun fact: that palm tree is older than your driving experience. And smarter.",
    "Notice how the other cars stay in their lanes? That's called a skill.",
    "I've calculated our survival odds. I'm not going to tell you.",
    "This is nice. Peaceful. I'm sure you'll ruin it.",
    "If you see a seagull, don't. Just don't.",
    "Somewhere, a driving instructor is waking up screaming.",
    "The sun is setting. On your career as a driver.",
    "I could drive this car myself, you know. I just enjoy the suspense.",
    "Quiet moment. Want me to put on something relaxing? Like a seatbelt?",
    "Ever thought about cycling? No? The cyclists thank you.",
    "Ah, the boulevard at golden hour. Smell that? It's your clutch.",
  ]),
  frein: L('frein', [
    "Brakes! Right there, under your foot, the whole time.",
    "Look at you, slowing down. Character development.",
    "Stopping. A bold, unusual choice. I approve.",
  ]),
  // nouvelles catégories
  recul: L('recul', [
    "Reverse? You're running away from your problems. Literally.",
    "Backing up. That's the most responsible thing you've done today.",
    "Beep. Beep. Beep. That's me, by the way. Doing the beeping.",
    "Mirrors exist. I mention it purely for the record.",
  ]),
  combo: L('combo', [
    "Okay. That's... actually a big combo. Don't let it go to your head.",
    "Ten near misses. The other drivers are writing angry poems.",
    "You're weaving like a sewing machine on espresso.",
    "Keep this up and I might have to respect you. Please don't.",
  ]),
  combo_perdu: L('combo_perdu', [
    "And there goes the combo. Into the guy's door.",
    "So close to greatness. So close to that bumper.",
    "Combo gone. Thoughts and prayers.",
    "You had one job. Two, if you count steering.",
  ]),
  defi_intro: L('defi_intro', [
    "I'm bored. Here's a dare.",
    "Let's make this interesting.",
    "Murphy's dare. Don't embarrass us.",
    "New challenge. Try not to cry.",
    "I bet you can't do this.",
    "Entertain me.",
  ]),
  defi_ok: L('defi_ok', [
    "Dare complete. I'm shocked. Genuinely shocked.",
    "Fine. You did it. I'll update your file.",
    "Okay, that was impressive. Don't quote me.",
    "Done. I owe you nothing, but here are some points.",
    "Well well well. The walnut has talent.",
    "Dare accepted, dare destroyed. Like everything else.",
  ]),
  defi_rate: L('defi_rate', [
    "Time's up. As expected. By me.",
    "Missed it. I'll lower my expectations. Again.",
    "Failed. I'd say I'm disappointed, but that implies I had hope.",
    "Clock ran out. So did your talent.",
    "No? Okay. I'll pick something easier. Like breathing.",
    "That's a fail. Write it down. Actually, I already did.",
  ]),
  police_arrive: L('police_arrive', [
    "Oh look, the police. They brought friends and sirens.",
    "Blue lights behind us. I'd like to state that I was kidnapped.",
    "Cops. Act natural. You know, like a normal person. Never mind.",
    "The police are here. Finally, someone to arrest you.",
  ]),
  police_etoile: L('police_etoile', [
    "More police. You're really popular tonight.",
    "They're calling for backup. And a priest.",
    "Heat's going up. So is my blood pressure. I don't have blood.",
    "Every patrol car in the city wants to meet you.",
  ]),
  police_echappe: L('police_echappe', [
    "We lost them. I'm as surprised as they are.",
    "Escaped. Somewhere a police chief is throwing a stapler.",
    "No more sirens. I can finally hear myself despair.",
    "Clean getaway. Well, dirty. But a getaway.",
  ]),
  police_arrete: L('police_arrete', [
    "Busted. I'll tell them it was all you. Because it was.",
    "Caught. Do you want me to call a lawyer, or a taxi?",
    "That's an arrest. Your mugshot will be very sunburnt.",
    "Busted. I'm going to need a new driver. Again.",
  ]),
  police_casse: L('police_casse', [
    "You wrecked a police car. That's going on your permanent record. In bold.",
    "One less cop car. Ten more angry cops.",
    "Officer down. Car down. Your future: down.",
    "That's assault on a squad car. They'll remember that.",
  ]),
  cascade: L('cascade', [
    "We're flying! Cars aren't supposed to fly!",
    "Airborne. Lovely view. Terrible landing coming.",
    "That's not a jump, that's a cry for help.",
    "Big air! The seagulls are furious.",
    "For a second there, we were a plane. A bad plane.",
  ]),
  daily_debut: L('daily_debut', [
    "Daily challenge. Same road for everyone. Same disappointment for me.",
    "Everyone in the world drove this road today. Let's beat them. Or at least some of them.",
    "Daily run. The clock is ticking. So is my patience.",
  ]),
  daily_fin: L('daily_fin', [
    "Time. Let's see how badly that went.",
    "And done. I'll pretend that was your warm-up.",
    "That's the clock. Tomorrow's another road. Thank goodness.",
  ]),
  fantome: L('fantome', [
    "You just passed your own ghost. Even your past self is disappointed.",
    "Your ghost is ahead. Your ghost is a better driver than you.",
    "Beat your best run's ghost. It took it personally.",
  ]),
  fete: L('fete', [
    "Next driver! Please be better than the last one.",
    "Swap seats. I hope this one has a license.",
    "Fresh victim. I mean driver. Fresh driver.",
    "New player. Same car. Same Murphy. Good luck.",
  ]),
  gagnant: L('gagnant', [
    "We have a winner. Everyone else, please practice.",
    "And the champion of chaos is decided.",
    "Winner! The rest of you, think about what you did.",
  ]),
};

// Leçons du premier tour (dites dans l'ordre, une par étape du didacticiel)
export const TUTO = L('tuto', [
  "Welcome to Low Sun. I'm Murphy. Let's see if you can drive. Speed up for me.",
  "Good. Now change lanes. Left, right, you know. Steering.",
  "Now brake. Hard. I want to feel it.",
  "Here's the fun part. Crash mode is on. Hit a car. Any car. I won't tell.",
  "See the points? Chain more cars into one crash for a bigger multiplier. They bank when things calm down.",
  "That's the basics. Open the menu for Near Miss, the daily challenge, replays and photo mode. Now go break something.",
]);

// Animateurs des stations de radio (pas Murphy : ils s'affichent dans le cadre de la radio)
export const DJ = {
  funk: [
    "You're locked on Low Sun FM. Funk, sun, and somebody else's insurance.",
    "Low Sun FM, keeping the bass low and the speed high.",
    "This is Low Sun FM. If your car's still in one piece, turn it up.",
  ],
  disco: [
    "Glitterball 98. Disco never died, it just learned to drive.",
    "You're on Glitterball 98. Spin the wheel, spin the record.",
    "Glitterball 98: four on the floor, four wheels on the road. Hopefully.",
  ],
  chill: [
    "After Hours Radio. Slow down, the sunset isn't going anywhere.",
    "This is After Hours. Smooth sounds for smooth drivers. And you.",
    "After Hours Radio. Breathe in, breathe out, check your mirrors.",
  ],
};
