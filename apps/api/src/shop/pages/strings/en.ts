import { orderEn } from './order.en.ts';
import { joinEn } from './join.en.ts';

/** English copy of the shop. `{name}` and friends are filled in by `fmt`. */
export const en = {
  common: {
    htmlTitle: 'Inside Joke',
    otherLanguage: 'עברית',
    privacy: 'Privacy',
    terms: 'Terms',
    support: 'Support',
    cancel: 'Cancel an order',
    seller: {
      name: 'Sold by',
      id: 'ID number',
      address: 'Address',
      phone: 'Phone',
      email: 'Email',
    },
    samples: 'Samples. The people in them are AI actors, not customers. They don’t exist.',
    footer: 'Films are AI-generated comedy, made from selfies people added of themselves. 18+.',
    home: 'Inside Joke, home',
    soundOff: 'Sound',
    soundOn: 'Sound on',
    play: 'Play: {title}',
    pause: 'Pause: {title}',
    films: {
      champion: 'The champion',
      loser: 'Last place',
      worst_trade: 'The worst trade',
      birthday: 'The birthday film',
    },
  },
  home: {
    title: 'Inside Joke: short films starring your actual friends',
    description:
      'Three awards films for your fantasy league, or a birthday film for a friend. They add their own selfies, AI does the filming. No app.',
    signTop: 'Now showing',
    signBottom: 'Your friends',
    h1: 'Short films starring your actual friends',
    lede: 'You write down what happened. They add their own selfies from a link. AI does the filming. No app, no account.',
    league: {
      name: 'League Awards',
      what: 'Three films for your fantasy league',
      cta: 'Get the awards',
    },
    birthday: {
      name: 'Birthday film',
      what: '45 seconds starring them',
      cta: 'Get the birthday film',
    },
    samplesNote:
      'These are samples, and the people in them are AI actors. They don’t exist. The people in yours do, and will have some explaining to do.',
    packTitle: 'Also in the League Awards',
    packText:
      'The champion gets a film. So does whoever finished last, and whoever made that trade.',
    howTitle: 'How it goes',
    how: [
      ['You pay, once.', 'The price covers everybody. Nobody else is asked for a cent.'],
      [
        'They add their own selfies.',
        'You send one link to the group. It works on any phone and takes about a minute. Add yours too.',
      ],
      ['You tell us what happened.', 'A few lines per film. Spare no one, within reason.'],
      [
        'You read the script.',
        'Change any line you like, or ask for another one. Nothing is filmed until you say so.',
      ],
      ['We film it.', 'The films land on a private page, with one link to send to everyone.'],
    ],
    faqTitle: 'Fair questions',
  },
  faq: {
    who: [
      'Who can add a face?',
      'Only its owner. Each person adds a selfie of themselves, from their own phone, and agrees to be in the films. You can’t upload somebody else’s photo, even as a surprise.',
    ],
    photos: [
      'What happens to the photos?',
      'A selfie goes to fal, the AI service that films, and is used for your films only. Anthropic, the AI service that writes and checks, gets what you write, the cast’s names and a few frames of the finished films. It doesn’t get the selfie. We delete each selfie 30 days after the films are delivered or 30 days after it was added, whichever is later. If the order is refunded, or the person removes it from the private link they got when they joined, it’s deleted at once.',
    ],
    absent: [
      'What if my friends don’t bother?',
      'One person is enough. If an award’s winner never adds a selfie, whoever did presents it in their absence, which is sometimes funnier. The birthday film is stricter: the birthday person has to be in it.',
    ],
    real: [
      'Will it look like them?',
      'It’s made by AI from one selfie, so expect a likeness, not a double. Every film is labelled as AI-generated.',
    ],
    language: [
      'Which languages?',
      'Subtitles come in English or Hebrew. The actors speak English.',
    ],
    refunds: [
      'Can I get my money back?',
      'Yes, all of it, by yourself, until you press “Film it”. After that there’s no refund for a change of heart, because the filming is paid for. If a film is faulty or we fail to deliver it, we always refund it. If someone in a film takes it down while it’s being filmed, write to us and we’ll look at it.',
    ],
    where: [
      'Where do you sell?',
      'Not in the EU, the EEA or the UK yet. We check the payer’s country before taking the money, so nobody there is charged by mistake.',
    ],
    age: ['How old do we have to be?', '18 or older, both the buyer and everyone in a film.'],
  },
  product: {
    emailLabel: 'Your email',
    emailHint: 'For your order link, and a note when the films are ready. Nothing else.',
    agree: 'I’m 18 or older and I accept the',
    agreeTerms: 'terms',
    pay: 'Pay {price}',
    paying: 'Opening the payment page…',
    factsTitle: 'What you’re buying',
    facts: {
      price: 'Price',
      priceText: '{price}, once, for the whole group. There’s nothing else to pay.',
      delivery: 'Delivery',
      refund: 'Refund',
      refundText:
        'All of it until you start the filming. After that, for any film that’s faulty or that we fail to deliver.',
    },
    underPay: 'You pay on PayPal’s own page. Not sold in the EU, EEA or UK yet.',
    testNote: 'Test order. No money moves.',
    noscript: 'Ordering needs JavaScript. Please turn it on and reload.',
    nextTitle: 'What happens after you pay',
    next: [
      'You get a link to send to the group. Everyone who wants in adds their own selfie.',
      'You write a few lines about what happened, and read the script before anything is filmed.',
      'We film it, and you get a page to send to everyone.',
    ],
    moreQuestions: 'All the other questions',
    errors: {
      name: 'Fill in the name first.',
      email: 'That email doesn’t look right. We need it to send you the order link.',
      agree: 'Tick the box to confirm you’re 18 or older and accept the terms.',
      invalid_body: 'Something in the form isn’t right. Check the name and the email.',
      payment_unavailable:
        'We couldn’t reach the payment service. You haven’t been charged. Try again in a minute.',
      test_code_required: 'This shop isn’t open yet. You haven’t been charged.',
      bad_test_code: 'The test code in this link isn’t right. Ask for a new link.',
      rate_limited: 'Too many tries in a row. Wait a few minutes and try again.',
      other: 'That didn’t work, and you haven’t been charged. Check your connection and try again.',
    },
    league: {
      title: 'League Awards: three films for your fantasy league, {price}',
      description:
        'Fifteen seconds each: the champion, last place and the worst trade, starring your actual leaguemates.',
      signName: 'Your league',
      signSuffix: 'The awards',
      signCount: '3 films',
      h1: 'Your fantasy league’s awards, as three short films',
      text: 'The champion, last place and the worst trade. Fifteen seconds each, starring your leaguemates, made with AI from selfies they add themselves.',
      delivery:
        'Three vertical videos to watch, download and share from a private page, usually minutes after you approve the scripts.',
      nameLabel: 'League name',
      namePlaceholder: 'Sunday Regrets',
      note: '',
    },
    birthday: {
      title: 'A birthday film starring them, {price}',
      description:
        'A 45-second comedy in three scenes, starring the birthday person and whoever else dares.',
      signName: 'Their name',
      signSuffix: 'Happy birthday',
      signCount: '45 seconds',
      h1: 'A birthday film with them in the lead',
      text: 'Three scenes, 45 seconds, up to four people. Made with AI from selfies they add themselves.',
      delivery:
        'One vertical video to watch, download and share from a private page, usually minutes after you approve the script.',
      nameLabel: 'Who’s having the birthday?',
      namePlaceholder: 'Their name',
      note: 'The birthday person has to add their own selfie and be 18 or older. So the film can’t be a surprise to them, only what happens in it.',
    },
  },
  watch: {
    leagueTitle: '{name}: the awards',
    birthdayTitle: 'A birthday film for {name}',
    description: 'Press play. AI-generated, starring people who said yes to this.',
    signLeague: 'The awards',
    signBirthday: 'Happy birthday',
    download: 'Download',
    share: 'Share',
    copied: 'Link copied',
    expired: 'The film’s link timed out. Reload the page to watch.',
    reload: 'Reload',
    empty: 'Nothing is showing yet. The films appear here once they’re ready.',
    note: 'AI-generated comedy. Everyone in it added their own selfie and agreed to be in it. Anyone in a film can take it down from their private link.',
    make: 'Make one for your group',
  },
  problem: {
    not_paid: [
      'The payment didn’t go through',
      'PayPal sent you back without a completed payment, so nothing was charged. If you changed your mind, no hard feelings.',
    ],
    blocked_country: [
      'We can’t sell to your country yet',
      'Inside Joke isn’t sold in the EU, the EEA or the UK for now. We checked before taking the money, so nothing was charged.',
    ],
    payment_unavailable: [
      'We couldn’t check the payment',
      'The payment service isn’t answering. Your payment may still be on its way. Check again in a minute before paying a second time.',
    ],
    again: 'Try again',
    check: 'Check again',
    home: 'Back to Inside Joke',
    help: 'Stuck? Write to',
  },
  testPay: {
    title: 'Pretend payment',
    banner: 'This is a test. No money moves.',
    text: 'This page stands in for PayPal while the shop is being tested. Press the button and the order counts as paid, with nothing charged.',
    item: '{product} for {name}',
    pay: 'Pretend to pay {price}',
    cancel: 'Go back without paying',
  },
  notFound: {
    title: 'Nothing at this address',
    text: 'If someone sent you this link, ask them to send it again. Part of it may have gone missing on the way, or the films were deleted.',
    home: 'Go to Inside Joke',
  },
  order: orderEn,
  join: joinEn,
};

/** The same shape with any text in it, so a missing translation fails the typecheck. */
type Texts<T> = T extends string
  ? string
  : T extends readonly unknown[]
    ? { [K in keyof T]: Texts<T[K]> }
    : { [K in keyof T]: Texts<T[K]> };
export type Strings = Texts<typeof en>;
