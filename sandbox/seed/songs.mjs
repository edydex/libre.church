// Placeholder songs for the practice church. Every text is in the public domain: the authors and
// translators died long ago, and each text was published before 1900.
const verses = (...texts) => texts.map((text, index) => `Verse ${index + 1}\n${text}`).join('\n\n')
const withChorus = (chorus, ...texts) => texts.map((text, index) => `Verse ${index + 1}\n${text}\n\nChorus\n${chorus}`).join('\n\n')

export const SONGS = [
  { title: 'Amazing Grace', authors: ['John Newton'], year: 1779, tags: ['Communal'], key: 'G',
    lyrics: verses(
      'Amazing grace! how sweet the sound,\nThat saved a wretch like me!\nI once was lost, but now am found,\nWas blind, but now I see.',
      '’Twas grace that taught my heart to fear,\nAnd grace my fears relieved;\nHow precious did that grace appear\nThe hour I first believed!',
      'Through many dangers, toils and snares,\nI have already come;\n’Tis grace has brought me safe thus far,\nAnd grace will lead me home.'),
    chordSheet: '[G]Amazing [G7]grace! how [C]sweet the [G]sound,\nThat [G]saved a wretch like [D]me!\nI [G]once was [G7]lost, but [C]now am [G]found,\nWas [Em]blind, but [D]now I [G]see.' },
  { title: 'Holy, Holy, Holy', authors: ['Reginald Heber'], year: 1826, tags: ['Communal', 'Choir'], key: 'D',
    lyrics: verses(
      'Holy, holy, holy! Lord God Almighty!\nEarly in the morning our song shall rise to Thee;\nHoly, holy, holy! merciful and mighty!\nGod in three Persons, blessed Trinity!',
      'Holy, holy, holy! all the saints adore Thee,\nCasting down their golden crowns around the glassy sea;\nCherubim and seraphim falling down before Thee,\nWhich wert, and art, and evermore shalt be.') },
  { title: 'Come, Thou Fount of Every Blessing', authors: ['Robert Robinson'], year: 1758, tags: ['Communal'], key: 'D',
    lyrics: verses(
      'Come, Thou Fount of every blessing,\nTune my heart to sing Thy grace;\nStreams of mercy, never ceasing,\nCall for songs of loudest praise.',
      'Here I raise my Ebenezer;\nHither by Thy help I’m come;\nAnd I hope, by Thy good pleasure,\nSafely to arrive at home.',
      'O to grace how great a debtor\nDaily I’m constrained to be!\nLet Thy goodness, like a fetter,\nBind my wandering heart to Thee.') },
  { title: 'When I Survey the Wondrous Cross', authors: ['Isaac Watts'], year: 1707, tags: ['Communal'], key: 'E',
    lyrics: verses(
      'When I survey the wondrous cross\nOn which the Prince of glory died,\nMy richest gain I count but loss,\nAnd pour contempt on all my pride.',
      'Forbid it, Lord, that I should boast,\nSave in the death of Christ my God!\nAll the vain things that charm me most,\nI sacrifice them to His blood.',
      'Were the whole realm of nature mine,\nThat were a present far too small;\nLove so amazing, so divine,\nDemands my soul, my life, my all.') },
  { title: 'It Is Well with My Soul', authors: ['Horatio G. Spafford'], year: 1873, tags: ['Communal', 'Solo'], key: 'C',
    lyrics: withChorus('It is well with my soul,\nIt is well, it is well with my soul.',
      'When peace, like a river, attendeth my way,\nWhen sorrows like sea billows roll;\nWhatever my lot, Thou hast taught me to say,\nIt is well, it is well with my soul.',
      'And, Lord, haste the day when the faith shall be sight,\nThe clouds be rolled back as a scroll;\nThe trump shall resound, and the Lord shall descend,\nEven so, it is well with my soul.') },
  { title: 'Blessed Assurance', authors: ['Fanny J. Crosby'], year: 1873, tags: ['Communal'], key: 'D',
    lyrics: withChorus('This is my story, this is my song,\nPraising my Savior all the day long;\nThis is my story, this is my song,\nPraising my Savior all the day long.',
      'Blessed assurance, Jesus is mine!\nO what a foretaste of glory divine!\nHeir of salvation, purchase of God,\nBorn of His Spirit, washed in His blood.',
      'Perfect submission, all is at rest,\nI in my Savior am happy and blest;\nWatching and waiting, looking above,\nFilled with His goodness, lost in His love.') },
  { title: 'What a Friend We Have in Jesus', authors: ['Joseph M. Scriven'], year: 1855, tags: ['Communal'], key: 'F',
    lyrics: verses(
      'What a friend we have in Jesus,\nAll our sins and griefs to bear!\nWhat a privilege to carry\nEverything to God in prayer!',
      'Have we trials and temptations?\nIs there trouble anywhere?\nWe should never be discouraged;\nTake it to the Lord in prayer.') },
  { title: 'A Mighty Fortress Is Our God', authors: ['Martin Luther', 'Frederick H. Hedge'], year: 1853, tags: ['Choir'], key: 'C',
    lyrics: verses(
      'A mighty fortress is our God,\nA bulwark never failing;\nOur helper He, amid the flood\nOf mortal ills prevailing.',
      'Did we in our own strength confide,\nOur striving would be losing,\nWere not the right Man on our side,\nThe Man of God’s own choosing.') },
  { title: 'Praise God, from Whom All Blessings Flow', authors: ['Thomas Ken'], year: 1674, tags: ['Communal'], key: 'G',
    lyrics: 'Verse 1\nPraise God, from whom all blessings flow;\nPraise Him, all creatures here below;\nPraise Him above, ye heavenly host;\nPraise Father, Son, and Holy Ghost.' },
  { title: 'Nothing but the Blood', authors: ['Robert Lowry'], year: 1876, tags: ['Communal', 'Youth'], key: 'G',
    lyrics: withChorus('Oh! precious is the flow\nThat makes me white as snow;\nNo other fount I know,\nNothing but the blood of Jesus.',
      'What can wash away my sin?\nNothing but the blood of Jesus;\nWhat can make me whole again?\nNothing but the blood of Jesus.') },
  { title: 'Jesus Loves Me', authors: ['Anna B. Warner'], year: 1860, tags: ['Youth'], key: 'C',
    lyrics: withChorus('Yes, Jesus loves me!\nYes, Jesus loves me!\nYes, Jesus loves me!\nThe Bible tells me so.',
      'Jesus loves me! this I know,\nFor the Bible tells me so;\nLittle ones to Him belong;\nThey are weak, but He is strong.'),
    chordSheet: '[C]Jesus loves me! [F]this I [C]know,\nFor the Bible tells me [G]so;\n[C]Little ones to [F]Him be[C]long;\nThey are weak, but [G]He is [C]strong.' },
  { title: 'Silent Night', authors: ['Joseph Mohr', 'John Freeman Young'], year: 1859, tags: ['Choir'], key: 'B♭',
    lyrics: verses('Silent night! Holy night!\nAll is calm, all is bright\nRound yon virgin mother and Child!\nHoly Infant, so tender and mild,\nSleep in heavenly peace,\nSleep in heavenly peace.') },
  { title: 'How Glorious Is Our Lord in Zion', russianTitle: 'Коль славен наш Господь в Сионе', authors: ['Михаил Херасков'], year: 1794, tags: ['Choir'], key: 'E♭',
    russianLyrics: 'Куплет 1\nКоль славен наш Господь в Сионе,\nНе может изъяснить язык.\nВелик Он в небесах на троне,\nВ былинках на земле велик.\n\nКуплет 2\nВезде, Господь, везде Ты славен,\nВ нощи, во дни сияньем равен.' },
]
