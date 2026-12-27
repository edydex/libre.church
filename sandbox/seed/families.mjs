// Made-up people. Every address ends in .test, which can never receive mail, and the phone numbers
// come from the range set aside for stories.

/** Families already signed up for camp: [parent, language, how they paid, emergency contact, [child, age, gender, allergies, medication]…]. */
export const CAMP_FAMILIES = [
  ['Olga Petrenko', 'en', 'card', 'Grandma', ['Mark Petrenko', 7, 'Boy', 'Peanuts'], ['Anna Petrenko', 9, 'Girl'], ['Luke Petrenko', 11, 'Boy']],
  ['Daniel Brooks', 'en', 'card', 'Grandpa', ['Ethan Brooks', 8, 'Boy', 'None', 'Albuterol inhaler, 2 puffs before sports']],
  ['Irina Sokolova', 'ru', 'check', 'Aunt Vera', ['Sofia Sokolova', 6, 'Girl'], ['Maria Sokolova', 8, 'Girl', 'Bee stings', 'EpiPen, in her backpack']],
  ['Victor Melnik', 'ru', null, 'Uncle Paul', ['David Melnik', 12, 'Boy'], ['Timothy Melnik', 10, 'Boy']],
  ['Hannah Reed', 'en', 'card', 'Grandma', ['Chloe Reed', 11, 'Girl']],
  ['Laura Carter', 'en', 'card', 'Grandpa', ['Emma Carter', 12, 'Girl', 'Penicillin'], ['Jack Carter', 9, 'Boy']],
  ['Pavel Gorin', 'ru', 'check', 'Aunt Vera', ['Daniel Gorin', 6, 'Boy'], ['Samuel Gorin', 8, 'Boy'], ['Esther Gorin', 10, 'Girl'], ['Naomi Gorin', 12, 'Girl']],
  ['Grace Kim', 'en', 'check', 'Uncle Paul', ['Lily Kim', 7, 'Girl', 'Milk']],
  ['Natalia Orlova', 'ru', 'card', 'Grandma', ['Kate Orlova', 10, 'Girl', 'None', 'Zyrtec 5 mg in the evening']],
  ['Andrew Foster', 'en', null, 'Grandpa', ['Noah Foster', 10, 'Boy'], ['Ben Foster', 12, 'Boy', 'Tree nuts']],
  ['Elena Bondar', 'ru', 'card', 'Aunt Vera', ['Alina Bondar', 8, 'Girl'], ['Roman Bondar', 11, 'Boy']],
  ['Michael Hayes', 'en', null, 'Uncle Paul', ['Owen Hayes', 7, 'Boy']],
  ['Svetlana Kravets', 'ru', 'card', 'Grandma', ['Polina Kravets', 9, 'Girl'], ['Artem Kravets', 13, 'Boy']],
  ['Rachel Moore', 'en', 'check', 'Grandpa', ['Abigail Moore', 11, 'Girl', 'Eggs']],
]
export const RETREAT_PEOPLE = [['Tim Marsh', 'card', 'L'], ['Vera Lane', 'check', 'M'], ['Oscar Bell', null, 'XL'], ['Judy Snow', 'card', 'S']]
export const GAME_NIGHT = [['Hannah Reed', 4], ['Omar Field', 2], ['Grace Kim', 3], ['Paul Winter', 5], ['Ruth Stone', 2]]

/** For people who join while you watch ("Add families"). */
export const PARENTS = ['Anna', 'Benjamin', 'Caroline', 'Dmitri', 'Emily', 'Felix', 'Georgia', 'Henry', 'Inna', 'James', 'Katherine', 'Leo', 'Marina', 'Nathan', 'Oksana', 'Peter', 'Rebecca', 'Stephen', 'Tatiana', 'William']
export const SURNAMES = ['Abbott', 'Baranov', 'Chen', 'Dawson', 'Ellis', 'Fedorov', 'Grant', 'Holub', 'Ivers', 'Jensen', 'Kovalenko', 'Lambert', 'Mercer', 'Novak', 'Owens', 'Porter', 'Quinn', 'Romero', 'Shevchuk', 'Tate', 'Ushakov', 'Vance', 'West', 'Yates']
export const BOYS = ['Adam', 'Caleb', 'Eli', 'Gabriel', 'Isaac', 'Jonah', 'Levi', 'Max', 'Nikita', 'Oliver', 'Simon', 'Theo']
export const GIRLS = ['Alice', 'Beth', 'Clara', 'Dasha', 'Eva', 'Hope', 'Ivy', 'Julia', 'Lydia', 'Mila', 'Nora', 'Vika']

export const emailOf = name => `${name.toLowerCase().replace(/[^a-z]+/g, '.')}@families.test`
export const phoneOf = number => `206-555-01${String(number % 100).padStart(2, '0')}`

/** People in the church's directory who have no account. */
export const DIRECTORY = [['Paul', 'Winter'], ['Ruth', 'Stone'], ['Miriam', 'Winter'], ['Hannah', 'Reed'], ['Grace', 'Kim'], ['Andrew', 'Foster'], ['Lena', 'Frost'], ['Tom', 'Turner'], ['Julia', 'Cole'], ['Simon', 'Walker']]
