/* Static game data: items, recipes, monsters, townsfolk. */

export const ITEMS = {
  wood:      { name: 'Oak Wood',       glyph: '🪵', sell: 6,  kind: 'material' },
  iron:      { name: 'Iron Ore',       glyph: '⛏️', sell: 9,  kind: 'material' },
  herb:      { name: 'Silverleaf',     glyph: '🌿', sell: 7,  kind: 'material' },
  mushroom:  { name: 'Cave Mushroom',  glyph: '🍄', sell: 8,  kind: 'material' },
  hide:      { name: 'Beast Hide',     glyph: '🟫', sell: 14, kind: 'material' },
  meat:      { name: 'Wild Meat',      glyph: '🍖', sell: 11, kind: 'material' },
  crystal:   { name: 'Gloom Crystal',  glyph: '💎', sell: 34, kind: 'material' },
  tooth:     { name: 'Monster Tooth',  glyph: '🦷', sell: 22, kind: 'trophy' },

  sword_wood:{ name: 'Wooden Sword',   glyph: '🗡️', sell: 18,  kind: 'weapon', dmg: 14 },
  sword_iron:{ name: 'Iron Sword',     glyph: '⚔️', sell: 120, kind: 'weapon', dmg: 26 },
  sword_gilt:{ name: 'Gilded Saber',   glyph: '🔱', sell: 260, kind: 'weapon', dmg: 40 },
  armor_leather:{ name: 'Leather Guard', glyph: '🥋', sell: 90, kind: 'armor', hp: 25 },
  armor_iron:{ name: 'Iron Plate',     glyph: '🛡️', sell: 190, kind: 'armor', hp: 55 },
  potion:    { name: 'Health Potion',  glyph: '🧪', sell: 32, kind: 'potion', heal: 45 },
  charm:     { name: 'Silverleaf Charm', glyph: '🪬', sell: 58, kind: 'potion', heal: 22 },
  lantern:   { name: 'Iron Lantern',   glyph: '🏮', sell: 70, kind: 'tool' },

  bread:     { name: 'Blackbriar Loaf', glyph: '🍞', sell: 4,  kind: 'food', heal: 12 },
  stew:      { name: 'Stag Stew',      glyph: '🍲', sell: 6,  kind: 'food', heal: 20 },
  ale:       { name: 'Mug of Ale',     glyph: '🍺', sell: 5,  kind: 'food', heal: 8 },

  dagger:    { name: 'Iron Dagger',    glyph: '🔪', sell: 72, kind: 'goods' },
  shield:    { name: 'Reinforced Shield', glyph: '🛡', sell: 104, kind: 'goods' },
  trinket:   { name: 'Copper Trinket', glyph: '🪙', sell: 52, kind: 'goods' },
  pelt:      { name: 'Cured Pelt',     glyph: '🧣', sell: 66, kind: 'goods' },
  carving:   { name: 'Oak Carving',    glyph: '🗿', sell: 44, kind: 'goods' }
};

export const RECIPES = [
  { id: 'sword_wood',  out: 'sword_wood',  qty: 1, cost: { wood: 3 } },
  { id: 'sword_iron',  out: 'sword_iron',  qty: 1, cost: { iron: 3, wood: 1 } },
  { id: 'dagger',      out: 'dagger',      qty: 1, cost: { iron: 2, wood: 1 } },
  { id: 'armor_iron',  out: 'armor_iron',  qty: 1, cost: { iron: 5, hide: 2 } },
  { id: 'armor_leather', out: 'armor_leather', qty: 1, cost: { hide: 3, herb: 1 } },
  { id: 'shield',      out: 'shield',      qty: 1, cost: { iron: 4, wood: 3 } },
  { id: 'potion',      out: 'potion',      qty: 1, cost: { herb: 2, mushroom: 1 } },
  { id: 'charm',       out: 'charm',       qty: 1, cost: { herb: 1, crystal: 1 } },
  { id: 'lantern',     out: 'lantern',     qty: 1, cost: { iron: 2, wood: 2 } },
  { id: 'sword_gilt',  out: 'sword_gilt',  qty: 1, cost: { iron: 4, crystal: 3, wood: 2 } },
  { id: 'trinket',     out: 'trinket',     qty: 1, cost: { iron: 1, crystal: 1 } },
  { id: 'carving',     out: 'carving',     qty: 1, cost: { wood: 4 } },
  { id: 'pelt',        out: 'pelt',        qty: 1, cost: { hide: 3, herb: 1 } }
];

export const SHOP_STOCK = [
  { id: 'potion', price: 46 },
  { id: 'iron', price: 18 },
  { id: 'herb', price: 15 },
  { id: 'wood', price: 12 },
  { id: 'mushroom', price: 16 }
];

export const MONSTERS = {
  hound: {
    name: 'Bramble Hound', hp: 58, speed: 5.2, dmg: 9, aggro: 26, reach: 2.6,
    attackEvery: 1.5, scale: 1, loot: [['hide', 1, 2, 0.9], ['tooth', 1, 1, 0.35], ['wood', 1, 1, 0.2]],
    hint: 'Fast, packs of three.'
  },
  wisp: {
    name: 'Mire Wisp', hp: 44, speed: 4.1, dmg: 12, aggro: 30, reach: 6.5,
    attackEvery: 2.2, scale: 1, loot: [['crystal', 1, 1, 0.7], ['mushroom', 1, 2, 0.4]],
    hint: 'Floats and strikes from range.'
  },
  golem: {
    name: 'Stone Golem', hp: 165, speed: 2.6, dmg: 20, aggro: 22, reach: 3.6,
    attackEvery: 2.6, scale: 1, loot: [['crystal', 1, 2, 0.9], ['iron', 2, 4, 0.8], ['tooth', 1, 1, 0.4]],
    hint: 'Slow, heavy, and rich in ore.'
  },
  bear: {
    name: 'Crag Bear', hp: 130, speed: 4.4, dmg: 19, aggro: 20, reach: 3.2,
    attackEvery: 2.3, scale: 1, loot: [['meat', 2, 3, 0.95], ['hide', 2, 3, 0.85], ['tooth', 1, 2, 0.5]],
    hint: 'A heavy brute from the north hills.'
  },
  boar: {
    name: 'Bristleback Boar', hp: 52, speed: 5.6, dmg: 11, aggro: 16, reach: 2.4,
    attackEvery: 1.7, scale: 1, neutral: true,
    loot: [['meat', 1, 3, 0.9], ['hide', 1, 2, 0.7], ['tooth', 1, 1, 0.25]],
    hint: 'Calm until struck. Then it charges.'
  },
  deer: {
    name: 'Ashfall Stag', hp: 30, speed: 6.2, dmg: 0, aggro: 0, reach: 0,
    attackEvery: 99, scale: 1, passive: true, fleeRange: 13,
    loot: [['meat', 1, 2, 0.85], ['hide', 1, 1, 0.6]],
    hint: 'Skittish grazers. They run when you come near.'
  },
  hare: {
    name: 'Field Hare', hp: 8, speed: 6.8, dmg: 0, aggro: 0, reach: 0,
    attackEvery: 99, scale: 1, passive: true, fleeRange: 9,
    loot: [['meat', 1, 1, 0.6], ['hide', 1, 1, 0.25]],
    hint: 'Small and quick. A lucky swing catches one.'
  }
};

/* townsfolk ------------------------------------------------------------ */
export const NPCS = [
  {
    id: 'mira', name: 'Mira Blackbriar', role: 'Baker', work: 'bakery', home: 'houseC',
    look: { female: true, skin: '#e0b295', hair: '#6b3f28', hairstyle: 'bun', shirt: '#b98a5e',
      pants: '#4a3b31', apron: true, accent: '#e6d8bc', eyes: '#5c4326' },
    traits: { diligence: 0.85, sociability: 0.55, greed: 0.45, courage: 0.5, curiosity: 0.35 },
    money: 260, goal: { label: 'Open a second bakery on a market plot', kind: 'plot', cost: 700, build: 'bakery' },
    startHour: 6, lines: ['The ovens do not wait for anyone, least of all me.',
      'Bread is a promise. You break it, people remember.', 'Pip is out again. That child has no fear.']
  },
  {
    id: 'torvald', name: 'Torvald Ironhand', role: 'Blacksmith', work: 'workshop', home: 'houseA',
    look: { skin: '#b5825f', hair: '#4a4a4a', beard: true, shirt: '#4b4038', pants: '#33302c',
      boots: '#241c14', accent: '#7c6a4c', eyes: '#3a3128' },
    traits: { diligence: 0.95, sociability: 0.35, greed: 0.5, courage: 0.7, curiosity: 0.4 },
    money: 320, goal: { label: 'Claim a plot and build a forge annex', kind: 'plot', cost: 1100, build: 'forge' },
    startHour: 7, lines: ['The workbench is yours when I am not at the anvil.',
      'Ore from the west hills rings true. The east ore is brittle.', 'A blade is only as honest as the arm that swings it.']
  },
  {
    id: 'sable', name: 'Sable Fen', role: 'Herbalist', work: 'woods', home: 'houseG',
    look: { female: true, skin: '#caa181', hair: '#2f2318', hairstyle: 'long', shirt: '#56683f',
      pants: '#3b3a2c', accent: '#8a9a63', eyes: '#38442c' },
    traits: { diligence: 0.7, sociability: 0.4, greed: 0.2, courage: 0.55, curiosity: 0.95 },
    money: 150, goal: { label: 'Catalogue twenty silverleaf blooms', kind: 'gather', target: 20 },
    startHour: 6, lines: ['Mushrooms grow where the light gives up.', 'The wilds are not cruel. They are only honest.',
      'I found a bloom today that closes when you look at it.']
  },
  {
    id: 'rowan', name: 'Rowan Alder', role: 'Guard captain', work: 'watchtower', home: 'watchtower',
    look: { skin: '#c4936b', hair: '#2a211a', beard: true, shirt: '#3f4a52', pants: '#2b3138',
      accent: '#7d8891', eyes: '#2c3a44' },
    traits: { diligence: 0.9, sociability: 0.5, greed: 0.2, courage: 0.95, curiosity: 0.3 },
    money: 210, goal: { label: 'Clear forty monsters from the outskirts', kind: 'hunt', target: 40 },
    startHour: 5, lines: ['The wall holds. That is all I ask of it.', 'Something big moved in the west woods last night.',
      'You fight like a farmer, but you fight.']
  },
  {
    id: 'pip', name: 'Pip', role: 'Child', work: 'plaza', home: 'houseC',
    look: { skin: '#e3b696', hair: '#8a5a2a', hairstyle: 'curly', shirt: '#c9a05c', pants: '#5a4a3a', height: 0.68 },
    traits: { diligence: 0.15, sociability: 0.95, greed: 0.1, courage: 0.75, curiosity: 1.0 },
    money: 12, goal: { label: 'Find a monster tooth for the collection', kind: 'item', item: 'tooth', target: 1 },
    startHour: 8, lines: ['Mama says I cannot go past the wall. I go past the wall.', 'Do you have a sword? Can I hold it?',
      'I saw a golem. It was HUGE. I am not scared.']
  },
  {
    id: 'elspeth', name: 'Elspeth Vane', role: 'Tavern keeper', work: 'tavern', home: 'tavern',
    look: { female: true, skin: '#d9ab8a', hair: '#7a2f2a', hairstyle: 'pony', shirt: '#7a4a3a',
      pants: '#3a2f2a', accent: '#c8a05a', apron: true, eyes: '#4a3020' },
    traits: { diligence: 0.6, sociability: 0.9, greed: 0.7, courage: 0.5, curiosity: 0.5 },
    money: 460, goal: { label: 'Save enough to retire by the sea', kind: 'wealth', target: 2000 },
    startHour: 10, lines: ['Ale for coin, gossip for free.', 'Doric is three cups in and already singing.',
      'A tavern hears every secret in a town this size.']
  },
  {
    id: 'garrick', name: 'Garrick Stone', role: 'Merchant', work: 'market', home: 'houseD',
    look: { skin: '#b98a68', hair: '#3a2a1e', beard: true, shirt: '#6a4a6a', pants: '#3a3244',
      accent: '#c0a060', eyes: '#3a2c1e' },
    traits: { diligence: 0.8, sociability: 0.75, greed: 0.95, courage: 0.3, curiosity: 0.5 },
    money: 620, goal: { label: 'Own the finest shop in Ashfall', kind: 'plot', cost: 1250, build: 'shop' },
    startHour: 7, lines: ['Everything has a price. Most people are just bad at guessing it.',
      'Bring me steel and hides. Bring me anything, really.', 'You want a plot? Coin first, dreams later.']
  },
  {
    id: 'nima', name: 'Nima Vell', role: 'Scholar', work: 'hall', home: 'houseE',
    look: { female: true, skin: '#d2a583', hair: '#4a3a2e', hairstyle: 'long', shirt: '#46566a',
      pants: '#31363f', accent: '#a8b4c0', eyes: '#3a4a5a' },
    traits: { diligence: 0.75, sociability: 0.4, greed: 0.15, courage: 0.35, curiosity: 1.0 },
    money: 180, goal: { label: 'Write the true history of Ashfall', kind: 'explore', target: 8 },
    startHour: 8, lines: ['The town records go back nine generations. Then they stop.', 'No one remembers who built the wall.',
      'You are in my notes now. Do try to be interesting.']
  },
  {
    id: 'bram', name: 'Bram Holt', role: 'Farmer', work: 'field', home: 'houseF',
    look: { skin: '#c08a5e', hair: '#5a4a2a', beard: true, shirt: '#7a7448', pants: '#4a4432',
      hat: 'straw', accent: '#c8b878', eyes: '#3a3a22' },
    traits: { diligence: 0.9, sociability: 0.5, greed: 0.4, courage: 0.4, curiosity: 0.2 },
    money: 190, goal: { label: 'Buy the field east of the wall', kind: 'wealth', target: 600 },
    startHour: 5, lines: ['Soil does not lie. People do.', 'Two harvests and I can buy the east field.',
      'The crows are bold this year. Bold crows mean a hard winter.']
  },
  {
    id: 'hessa', name: 'Hessa Quill', role: 'Hunter', work: 'woods', home: 'houseB',
    look: { female: true, skin: '#c99b76', hair: '#241c14', hairstyle: 'pony', shirt: '#4a5240',
      pants: '#33352a', accent: '#8a7a4a', eyes: '#3a4a32' },
    traits: { diligence: 0.8, sociability: 0.3, greed: 0.4, courage: 0.9, curiosity: 0.6 },
    money: 240, weapon: 'sword_iron', goal: { label: 'Track down the great dire hound', kind: 'hunt', target: 25 },
    startHour: 6, lines: ['Quiet. You are louder than the hound already.', 'Three hounds, one arrow. Bad arithmetic.',
      'The woods give, if you ask politely and carry steel.']
  },
  {
    id: 'doric', name: 'Doric', role: 'Miner', work: 'tavern', home: 'houseH',
    look: { skin: '#b07850', hair: '#4a4038', beard: true, shirt: '#5a4a3a', pants: '#3a342c',
      accent: '#8a7048', eyes: '#3a2a1a' },
    traits: { diligence: 0.3, sociability: 0.8, greed: 0.3, courage: 0.6, curiosity: 0.3 },
    money: 95, goal: { label: 'Drink away the mine money', kind: 'drink', target: 12 },
    startHour: 11, lines: ['The mine has more holes than my boots.', 'One more cup and I will tell you about the deep shaft.',
      'Elspeth waters the ale. I still drink it.']
  },
  {
    id: 'lysa', name: 'Lysa Wren', role: 'Weaver', work: 'home', home: 'houseA',
    look: { female: true, skin: '#d8b18c', hair: '#8a5a2a', hairstyle: 'long', shirt: '#8a6a8a',
      pants: '#3e3444', accent: '#c9b0c0', eyes: '#4a3a4a' },
    traits: { diligence: 0.7, sociability: 0.6, greed: 0.5, courage: 0.3, curiosity: 0.7 },
    money: 340, goal: { label: 'Open a weaving shop of her own', kind: 'plot', cost: 900, build: 'shop' },
    startHour: 9, lines: ['Thread is cheap. Patience is not.', 'I weave a pattern for every person I meet.',
      'One day my name will be above a door on that street.']
  },
  {
    id: 'orin', name: 'Orin Pike', role: 'Watchman', work: 'gate', home: 'houseB',
    look: { skin: '#a8734f', hair: '#1e1812', shirt: '#3f4a52', pants: '#2b3138', accent: '#7d8891', eyes: '#2c3a44' },
    traits: { diligence: 0.75, sociability: 0.45, greed: 0.2, courage: 0.8, curiosity: 0.25 },
    money: 160, goal: { label: 'Earn a captain rank from Rowan', kind: 'hunt', target: 15 },
    startHour: 6, lines: ['Nothing passes this gate without a look.', 'Rowan never sleeps. I think he is not human.',
      'Gate duty. Two hundred paces, four hundred times.']
  },
  {
    id: 'wen', name: 'Wen', role: 'Minstrel', work: 'plaza', home: 'houseE',
    look: { female: false, skin: '#c79570', hair: '#332418', hairstyle: 'long', shirt: '#6a3a3a',
      pants: '#3a2f2a', accent: '#c9a05a', eyes: '#4a3424' },
    traits: { diligence: 0.35, sociability: 1.0, greed: 0.5, courage: 0.4, curiosity: 0.8 },
    money: 130, goal: { label: 'Play for a crowd at the fountain', kind: 'social', target: 30 },
    startHour: 12, lines: ['A coin for a song? A song for a coin?', 'I am writing a ballad about the wall. It is mostly about the wall.',
      'Everyone is a story. You look like a short one.']
  },
  /* the bandit camp beyond the wall */
  {
    id: 'gorr', name: 'Gorr Vask', role: 'Bandit', work: 'banditCamp', home: 'banditCamp', bandit: true,
    look: { skin: '#a87452', hair: '#241a12', beard: true, shirt: '#4a3a2e', pants: '#2e2720',
      accent: '#8a2f22', eyes: '#2a1c12' },
    traits: { diligence: 0.4, sociability: 0.5, greed: 0.75, courage: 0.85, curiosity: 0.4 },
    money: 80, goal: { label: 'Fill the camp chest with town gold', kind: 'wealth', target: 600 },
    startHour: 8, lines: ['The wall keeps the soft folk in. It keeps nobody out.', 'Ashfall owes us. We come to collect.',
      'Join us and eat well. Or stay and be prey.']
  },
  {
    id: 'marla', name: 'Marla Rook', role: 'Bandit', work: 'banditCamp', home: 'banditCamp', bandit: true,
    look: { female: true, skin: '#c79676', hair: '#3a1f1a', hairstyle: 'pony', shirt: '#5a3a34', pants: '#33292a',
      accent: '#a8824a', eyes: '#3a2420' },
    traits: { diligence: 0.55, sociability: 0.65, greed: 0.7, courage: 0.7, curiosity: 0.5 },
    money: 110, goal: { label: 'Buy a swift horse with raid gold', kind: 'wealth', target: 500 },
    startHour: 8, lines: ['The camp is no home, but no one here asks where you came from.', 'A raid is honest work. Mostly.',
      'The watch never follows us past the trees.']
  },
  {
    id: 'tobbin', name: 'Tobbin Grell', role: 'Bandit', work: 'banditCamp', home: 'banditCamp', bandit: true,
    look: { skin: '#b98763', hair: '#2a2a2a', hairstyle: 'short', shirt: '#3f4636', pants: '#2c2f27',
      accent: '#6a5a3a', eyes: '#2c2c22' },
    traits: { diligence: 0.3, sociability: 0.4, greed: 0.6, courage: 0.55, curiosity: 0.7 },
    money: 60, goal: { label: 'Find a lock that will not open', kind: 'explore', target: 6 },
    startHour: 8, lines: ['I used to mind the gate, you know. Then I minded my purse.', 'Locks are only promises with better manners.',
      'If the watch asks, you never saw us.']
  }
];

/* Speech that depends on what the NPC is doing right now. */
export const ROLE_ACTIVITY = {
  work: ['Working. Talk while I swing.', 'The day is short and my hands are slow.', 'Not now — this will not wait.'],
  eat: ['Bread and a moment of quiet. Bliss.', 'Sit, if you like. The stew is passable.'],
  sleep: ['I was sleeping. You knocked. You knocked on my door.', 'Morning again. It always comes.'],
  social: ['Have you met this one? No sense, but good company.', 'We were just talking about you. Kindly, mostly.'],
  wander: ['Just walking. The town looks different at this hour.', 'Do you ever just look at the wall?'],
  gather: ['The forest keeps giving, if you know where to look.', 'Careful near the rocks. The golems nest there.'],
  hunt: ['Keep behind me. They bite in threes.', 'I have been tracking this one for two days.'],
  shop: ['Coin for coin, that is the trade.', 'I might buy that from you. For a fair price.'],
  patrol: ['Move along. Nothing out there is friendly.', 'The gate stands. Good.'],
  idle: ['Good day to you.', 'Ashfall is quiet today. That worries me.']
};
