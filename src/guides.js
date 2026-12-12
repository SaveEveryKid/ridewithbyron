// Buyer guides. The writing is general buying advice; every figure a guide shows (price, seats, towing,
// dimensions) is read at request time from the dealership's listing for a unit in stock at Florence.
// Manufacturer model-year specifications are NOT reproduced here from memory: where the dealership's
// listing doesn't state something, the page says "Not confirmed here".
const t = (u) => `${u.title || ''} ${u.model || ''}`;
const isRanger = (u) => u.family === 'Ranger';
const has = (u, re) => re.test(t(u));

const GUIDES = [
  {
    slug: 'ranger-1000-vs-ranger-xp-1000', title: 'Polaris Ranger 1000 vs Ranger XP 1000',
    description: 'How to choose between a Ranger 1000 and a Ranger XP 1000, with the units in stock at Shoals Outdoor Sports in Florence, AL right now.',
    intro: 'Both are full-size Rangers. The question is whether the XP’s extra capability is worth the extra money for the way you’ll use it. Start with the work, not the badge.',
    sides: [
      { label: 'Ranger 1000', match: (u) => isRanger(u) && has(u, /\b1000\b/) && !has(u, /\bXP\b|\bXD\b|northstar/i) },
      { label: 'Ranger XP 1000', match: (u) => isRanger(u) && has(u, /\bXP 1000\b/i) && !has(u, /northstar/i) },
    ],
    sections: [
      ['Start with the heaviest job', 'Write down the heaviest thing you’ll tow and the heaviest load you’ll carry in the bed, then compare those numbers against the towing and payload ratings listed for each unit below. If the smaller machine covers it with room to spare, it’s usually the better buy.'],
      ['Ride and terrain', 'If your property is rough, rutted or steep, compare ground clearance and suspension on the listings and take both for a look in person. Byron can walk you around each one on the lot.'],
      ['Trim matters as much as the model', 'Within either model, trim decides things like power steering, a roof or a winch. On this site a feature is only shown on a unit when the dealership’s listing for that exact unit establishes it — so compare the “Confirmed on this unit” lists, not the model name.'],
    ],
  },
  {
    slug: 'northstar-premium-vs-ultimate', title: 'Ranger NorthStar Premium vs NorthStar Ultimate',
    description: 'Choosing between NorthStar Premium and NorthStar Ultimate trims on a Polaris Ranger, with live Florence, AL inventory.',
    intro: 'Both NorthStar trims give you a factory enclosed cab with heat and air conditioning. The difference is in what else comes with it — and that changes by model year, so read the listing for the unit you’re looking at.',
    sides: [
      { label: 'NorthStar Premium', match: (u) => isRanger(u) && has(u, /northstar/i) && has(u, /premium/i) },
      { label: 'NorthStar Ultimate', match: (u) => isRanger(u) && has(u, /northstar/i) && has(u, /ultimate/i) },
    ],
    sections: [
      ['What you get either way', 'A sealed cab, heat and air conditioning are what make it a NorthStar. If year-round comfort is the reason you’re shopping, both trims deliver it.'],
      ['What to check on the listing', 'Display and audio, winch, lighting and seat upgrades are the usual differences between trims, and they vary by year. Open the unit you’re considering and look at “Confirmed on this unit” and “Options listed on this unit”. If something you need isn’t listed, ask Byron to check that exact machine.'],
      ['Is the upgrade worth it?', 'Price the difference between two units of the same year and seating below. Then ask whether you’d add those items yourself later — factory equipment is usually cleaner than adding it after.'],
    ],
  },
  {
    slug: 'ranger-150-vs-rzr-200', title: 'Polaris Ranger 150 vs RZR 200 for young riders',
    description: 'Ranger 150 or RZR 200 for a young rider? What to compare, with the youth units in stock in Florence, AL.',
    intro: 'Both are youth side-by-sides with a passenger seat. One leans toward chores and trail-following, the other toward sport riding. The rider’s age, size and experience matter more than the spec sheet.',
    sides: [
      { label: 'Ranger 150', match: (u) => has(u, /ranger 150/i) },
      { label: 'RZR 200', match: (u) => has(u, /rzr 200/i) },
    ],
    sections: [
      ['Check the age rating first', 'Every youth vehicle carries a manufacturer’s minimum age on its warning label and in its owner’s manual. Confirm it on the unit itself before anything else — Byron will show you.'],
      ['Bring the rider', 'Have your rider sit in both. They should reach the pedals and wheel comfortably with the seat belt on and a helmet on. Fit decides this more often than features.'],
      ['Parental controls', 'Ask Byron to show you the speed limiting and any geofence or app controls on the exact unit — they differ by model and year, and they are the features parents use most.'],
    ],
  },
  {
    slug: 'side-by-side-for-the-farm', title: 'Choosing a side-by-side for farm and property work',
    description: 'How to pick a utility side-by-side for farm, ranch or property work — seating, bed, towing and cab — with live Florence, AL inventory.',
    intro: 'A work machine earns its keep on ordinary days: feed, fence, firewood, checking stock. Buy for the job you do every week, not the one you do once a year.',
    sides: [
      { label: 'Polaris Ranger', match: (u) => isRanger(u) },
      { label: 'Sportsman ATVs', match: (u) => u.vtype === 'ATVs' && u.family === 'Sportsman' },
    ],
    sections: [
      ['Seats: three or a crew?', 'A three-seat machine is shorter and turns tighter around gates and barns. A crew model carries a work party or the family. On this site, seat counts are shown only when the dealership’s listing for that unit states them.'],
      ['Bed and towing', 'Compare bed capacity, payload and towing on the listings below against your real loads — a full feed tote, a sprayer, a loaded trailer. Leave a margin.'],
      ['Open, roofed or enclosed', 'If you’re out in January and August, an enclosed cab with heat and air changes how often you use the machine. If it’s mostly fair-weather work, a roof and windshield may be all you need.'],
      ['ATV instead?', 'An ATV fits where a side-by-side can’t and costs less. It carries one rider and far less cargo. Plenty of farms end up with one of each.'],
    ],
  },
  {
    slug: 'what-size-trailer', title: 'What size trailer do you need?',
    description: 'How to size a utility trailer for a side-by-side, ATV or mower: length, width, weight and ramp — with trailers in stock in Florence, AL.',
    intro: 'A trailer has to fit three numbers: how long the machine is, how wide it is, and how much it weighs with fuel and gear. Get those from the unit’s own listing, not from a rule of thumb.',
    sides: [
      { label: 'Trailers in stock', match: (u) => u.vtype === 'Trailers' },
      { label: 'Side-by-sides to haul', match: (u) => u.vtype === 'Side-by-Sides' },
    ],
    sections: [
      ['Length and width', 'Take the machine’s overall length and width from its listing and add room to tie down front and rear. Measure the deck between the rails or fenders — that’s the usable width, and it’s narrower than the trailer’s overall width.'],
      ['Weight', 'Add the machine’s weight, fuel, accessories and whatever rides in the bed. That total has to be under the trailer’s payload rating, and the trailer plus load has to be within what your truck and hitch are rated to pull. Check the trailer’s rating plate and your truck’s door-jamb sticker.'],
      ['Ramp and tie-downs', 'A full-width gate or ramps rated for the load, and four solid tie-down points, matter more than an extra foot of deck.'],
      ['Not sure?', 'Tell Byron which machine and which truck. He’ll match a trailer from the Florence lot to them.'],
    ],
  },
  {
    slug: 'buying-on-a-budget', title: 'Buying on a budget',
    description: 'How to shop the Florence, AL inventory on a budget: published prices, pre-owned units, and what to ask for.',
    intro: 'A budget works best as an out-the-door number — the price plus tax, title and registration — rather than a sticker price or a monthly payment.',
    sides: [
      { label: 'Under $15,000 (published price)', match: (u) => u.price != null && u.price < 15000 && ['Side-by-Sides', 'ATVs'].includes(u.vtype) },
      { label: 'Pre-owned', match: (u) => u.condition === 'Used' },
    ],
    sections: [
      ['Shop published prices', 'The lists on this page only count units whose price the dealership has published. A unit marked “Get Today’s Price” isn’t counted as inside any budget — ask Byron and he’ll tell you where it lands.'],
      ['Look at last year’s models and pre-owned', 'A prior-year or pre-owned unit can put you in a bigger machine for the same money. Ask Byron what he knows about a pre-owned unit’s history.'],
      ['Decide on accessories up front', 'A roof, windshield or winch added at purchase can go into the same number. Accessories shown in photos aren’t included unless the listing says so.'],
      ['About payments', 'The payment estimator on each unit page is plain arithmetic on the numbers you type in. Your actual rate and term come from a lender after a credit application — Byron can start one with you.'],
    ],
  },
  {
    slug: 'out-the-door-pricing', title: 'What “out-the-door price” means',
    description: 'What goes into an out-the-door price on a side-by-side, ATV or boat in Alabama, and how to ask Byron Green for yours.',
    intro: 'The out-the-door price is the total you pay to take the machine home. It’s the one number that lets you compare offers fairly.',
    sides: [],
    sections: [
      ['What’s in it', 'The selling price of the unit, any accessories you add, sales tax for where you’ll register it, and title and registration where they apply. If you have a trade, its value comes off; if you owe on it, the payoff is added.'],
      ['Why Byron asks for your ZIP', 'Tax and registration depend on where you live. Your ZIP lets Byron work the number for your county instead of guessing.'],
      ['Why it isn’t instant', 'Byron works each out-the-door price up himself and confirms it with you. The form on this site is a request — no number is final until he sends it to you.'],
      ['MSRP isn’t the price', 'Some units show “Get Today’s Price” because the dealership doesn’t publish their selling price. The manufacturer’s MSRP is a list price, not what you’ll pay. Ask and Byron will give you today’s number.'],
    ],
  },
];
const guideBySlug = new Map(GUIDES.map((g) => [g.slug, g]));
export { GUIDES, guideBySlug };
