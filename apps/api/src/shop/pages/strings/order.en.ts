/** The order page. All of it but `page` goes to the browser as JSON. */
export const orderEn = {
  title: '{name}: your order',
  test: 'Test order. No money moved.',
  noscript: 'This page needs JavaScript. Please turn it on and reload.',
  sign: {
    casting: 'Now casting',
    writing: 'Writing',
    scripts: 'Scripts are in',
    filming: 'Now filming',
    ready: 'Now showing',
    refunded: 'Cancelled',
    pending: 'One moment',
  },
  keep: {
    title: 'Keep this link',
    text: 'There’s no account, so this page’s link is your way back in. Whoever has it runs the order: save it, and don’t post it in the group.',
    copy: 'Copy my order link',
  },
  copied: 'Copied',
  cast: {
    title: 'Get your people in',
    textLeague: 'Everyone in a film adds their own selfie. Send this to the league:',
    textBirthday: 'Everyone in the film adds their own selfie. Send this to the friends:',
    messageLeague:
      '{name} is getting awards films this year, starring us. Add a selfie so you’re in them. It takes a minute and there’s nothing to pay or install: {url}',
    messageBirthday:
      'We’re making a short birthday film for {name}, starring us. Add a selfie so you’re in it. It takes a minute and there’s nothing to pay or install: {url}',
    starTitle: 'And this one to {name}',
    starText:
      'They have to add their own selfie, so they’ll know a film is coming. What happens in it is between you and us.',
    messageStar:
      '{name}, you’re getting a birthday film and you’re the star. It needs a selfie, and only you can add it. It takes a minute and there’s nothing to pay or install: {url}',
    whatsapp: 'Send on WhatsApp',
    share: 'Share another way',
    copyMessage: 'Copy the message',
    mine: 'Add my own selfie',
    inTitle: 'In so far',
    nobody: 'Nobody yet. Start with your own selfie: one person is enough.',
    nobodyBirthday: 'Nobody yet. The first one we need is {name}.',
    left: 'removed their selfie',
  },
  brief: {
    titleLeague: 'Say what happened',
    titleBirthday: 'Tell us about {name}',
    introLeague:
      'A few lines each. The more specific, the funnier. Say “his running back”, not a real player’s name: real players and teams can’t be in the films.',
    introBirthday:
      'A few lines about habits, catchphrases and old crimes. The more specific, the funnier. Leave out famous people: they can’t be in the film.',
    waiting: 'You can start writing now. You choose the cast once someone has added a selfie.',
    kept: 'Your draft is saved in this browser.',
    ask: {
      champion: 'How did they win it?',
      loser: 'How did it go so wrong?',
      worst_trade: 'What was the trade?',
      birthday: 'What should the film know?',
    },
    example: {
      champion:
        'Maya started the season 1 and 5, changed nothing, and won it all. Her victory speech is still going on.',
      loser:
        'Theo took a kicker in round three and forgot to set his lineup twice. He says it was a rebuilding year.',
      worst_trade:
        'Gus gave up his two best players for someone who got hurt that Sunday. He called it “thinking long term”.',
      birthday:
        'She’s turning 40, opens every hour-long call with “quick question”, and has never once been on time.',
    },
    prompts: {
      champion: ['It was luck because ', 'In the speech they said ', 'They won’t shut up about '],
      loser: ['The draft mistake was ', 'Their excuse is ', 'The punishment is '],
      worst_trade: ['They gave up ', 'They got ', 'At the time they said '],
      birthday: [
        'They always say ',
        'They’re never ',
        'The story everyone tells is ',
        'They’re turning ',
      ],
    },
    star: {
      champion: 'Who won?',
      loser: 'Who came last?',
      worst_trade: 'Who made the trade?',
      birthday: 'Which one is {name}?',
    },
    absent: 'They’re not here',
    absentNote:
      'That works. The cast presents the award in their absence. Say who it is in the text above.',
    cast: 'Who’s in the film?',
    castNote: 'Up to {max}.',
    castFull: 'A film fits {max} people. Take someone out first.',
    genre: 'Genre',
    genres: {
      action_trailer_80s: '80s action trailer',
      nature_documentary: 'Nature documentary',
      telenovela: 'Telenovela',
      sports_commentary: 'Sports commentary',
    },
    needText: 'Write a line or two about what happened.',
    needStar: 'Choose who this is about.',
    needCast: 'Choose at least one person for the cast.',
    needFaces: 'Someone has to add a selfie first. It can be you.',
    needStarSelfie:
      'Choose which one is {name}. If they’re not on the list, they need to add their own selfie first.',
  },
  write: {
    one: 'Write the script',
    many: 'Write {n} scripts',
    sending: 'Sending…',
    disclosure: 'Pressing the button sends this to two AI services, and means you agree to it:',
    providers: [
      [
        'Anthropic (Claude)',
        'gets what you wrote and the cast’s names, to write the scripts and check them, and a few frames of the finished films, to check they’re safe to deliver.',
      ],
      [
        'fal (MiniMax video model)',
        'gets the cast’s selfies and the written scenes, to make the films.',
      ],
    ],
    partial: 'We’ll write the ones you’ve filled in. The rest can wait.',
  },
  script: {
    writing: 'Writing the script. It takes a minute or so.',
    scene: 'Scene {n}',
    line: 'Line',
    spoken: 'Spoken, in English',
    subtitle: 'Subtitle',
    says: '{role} says',
    voice: 'Narrator',
    edit: 'Tap any line to change it.',
    save: 'Save my changes',
    saving: 'Saving…',
    saved: 'Saved',
    rewrite: 'Write a different one',
    noRewrite: 'You’ve used up the rewrites for this one. You can still change the lines.',
    restart: 'Change what happened',
    restartBack: 'Keep this script',
    starring: 'Starring',
  },
  film: {
    title: 'Happy with it?',
    titleMany: 'Happy with them?',
    warning:
      'Read it through first. Once you press “Film it” you can’t cancel for a refund, because the filming is paid for. If a film is faulty or we fail to deliver it, we always refund it. We also delete what you wrote about it.',
    one: 'Film it',
    many: 'Film all {n}',
    starting: 'Starting…',
    openEditor: 'Finish or drop the changes you’re making above first.',
  },
  progress: {
    paid: 'In the queue. Filming starts shortly.',
    generating: 'Filming.',
    wait: 'It usually takes minutes, longer when it’s busy. You can close this page. Filming carries on, and we email you when it’s done.',
  },
  ready: {
    send: 'Send it to everyone',
    sendMany: 'Send them to everyone',
    text: 'This link shows the finished films and nothing else. It’s safe to post in the group.',
    messageLeague: 'The {name} awards are in: {url}',
    messageBirthday: '{name}, this is for you: {url}',
    copyLink: 'Copy the link',
    open: 'Open the page',
    download: 'Download',
    stale: 'The film’s link timed out.',
    reload: 'Load it again',
    untitled: 'Untitled',
  },
  failed: {
    title: 'This one didn’t make it',
    text: 'Either something broke on our side or the film didn’t pass our safety check. Start it over below, it costs nothing. If it fails again, write to us and we’ll refund it.',
  },
  deleted: {
    title: 'Someone in this film took it down',
    text: 'It’s gone for everyone, which is their right. You can make it again, without them if need be.',
  },
  leave: {
    title: 'Change of plans',
    refund: 'Cancel and get my money back',
    refundText: 'You get the full {price} back, and everyone’s selfies are deleted.',
    refundYes: 'Yes, cancel and refund',
    refundNo: 'Keep my order',
    refunding: 'Refunding…',
    noRefund:
      'Filming has started, so this order can’t be cancelled here. If something went wrong, write to us.',
    delete: 'Delete everything',
    deleteText:
      'Deletes the films, everyone’s selfies, the scripts and your email, right now and for good. We keep only the record of the sale.',
    deleteUnrefunded: 'This isn’t a refund. If you want your money back, cancel the order first.',
    deleteYes: 'Yes, delete it all',
    deleteNo: 'Don’t delete',
    deleting: 'Deleting…',
    support: 'Need a human? Write to',
  },
  refunded: {
    title: 'Cancelled and refunded',
    text: 'The full {price} is on its way back through PayPal. Everyone’s selfies are deleted.',
    textTest: 'This was a test order, so there was no money to send back.',
  },
  pending: {
    title: 'PayPal is checking the payment',
    text: 'Sometimes PayPal holds a payment for review before passing it on. There’s nothing for you to do, and no need to pay again. This page opens up by itself once it clears, and you can come back to it any time.',
  },
  gone: {
    title: 'Deleted',
    text: 'The films, the selfies, the scripts and your email are gone. You can close this page.',
    notFound: 'This order no longer exists.',
  },
  receipt: {
    title: 'Receipt',
    number: 'Order number',
    date: 'Paid on',
    what: 'Order',
    amount: 'Amount',
    test: 'nothing was charged',
  },
  offline: 'No connection. What you wrote is safe, and we’ll keep trying.',
  errors: {
    invalid_body: 'Something here isn’t filled in right. Check the text and the cast.',
    wrong_film: 'That film isn’t part of this order. Reload the page and try again.',
    star_required: 'The birthday film needs the birthday person in it. Choose who they are.',
    star_not_in_cast: 'The person the film is about has to be in the cast.',
    not_paid: 'This order isn’t paid, or was refunded, so nothing can be changed.',
    cast_without_consent:
      'Someone in the cast has removed their selfie. Take them out, or ask them to add it again.',
    already_filming: 'That film is already being written or filmed. It can’t be started over now.',
    too_many_scripts:
      'This order has used all its scripts. Work with the lines you have, or write to us.',
    too_many_filmings: 'This film has been made as many times as an order allows. Write to us.',
    shape_changed: 'The script changed in the meantime. Reload the page and edit it again.',
    not_editable: 'This script can’t be changed any more. Filming may have started.',
    not_rewritable: 'This script can’t be rewritten any more. Filming may have started.',
    too_many_attempts: 'You’ve used up the rewrites for this film. You can still change the lines.',
    nothing_to_film: 'There’s no finished script to film yet.',
    not_refundable:
      'Filming has started, so this order can’t be cancelled here. If something went wrong, write to us.',
    payment_pending:
      'PayPal is still checking your payment. You can delete everything once it’s settled.',
    payment_unavailable:
      'The payment service isn’t answering. Nothing changed. Try again in a minute.',
    filming: 'A film is being made right now. You can delete everything as soon as it’s done.',
    not_found: 'This order no longer exists.',
    rate_limited: 'Too many tries in a row. Wait a few minutes and try again.',
    body_too_large: 'That’s too much text. Cut it down a little.',
    network: 'No connection. Nothing was sent. Try again.',
    internal: 'Something broke on our side. Try again in a minute.',
  },
};
