'use client'

// Shared by the website's Home groups page and the leader's private page.
// Add a language by adding one entry here.
const en = {
  languageName: 'English',
  title: 'Home groups',
  intro: 'Small groups meet in homes during the week to study the Bible, pray and get to know each other. Leaders decide each week whether their group meets.',
  loading: 'Loading groups…', failed: 'The groups could not be loaded. Please try again.', none: 'No home groups are listed yet.',
  weekdays: ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'],
  audiences: { all: 'For everyone', 'young-adults': 'Young adults', teens: 'Teens' } as Record<string, string>,
  leaders: (names: string) => `Led by ${names}`,
  meeting: (day: string) => `Meeting ${day}`,
  notMeeting: (day: string) => `No meeting ${day}`,
  unknown: (day: string) => `${day}: not confirmed yet`,
  visit: 'I’d like to visit', name: 'Your name', contact: 'Email or phone', message: 'Message (optional)', send: 'Send', sending: 'Sending…', cancel: 'Cancel',
  sent: 'Thank you! The group leaders will get in touch with you.',
  privacy: 'Your request goes only to this group’s leaders.',
  // The leader's private page
  yourGroup: 'Your home group', yourGroupIntro: 'Let people know whether your group meets. The website shows this, with your note.',
  yes: 'We meet', no: 'No meeting', clear: 'Clear', notePlaceholder: 'For example: Pavel’s house, 7pm', save: 'Save note', saved: 'Saved',
  notePublic: 'The note is public. Please don’t write a street address.',
}

export type HomeGroupText = typeof en

const ru: HomeGroupText = {
  languageName: 'Русский',
  title: 'Домашние группы',
  intro: 'Малые группы собираются по домам в течение недели: изучают Библию, молятся и узнают друг друга. Руководители каждую неделю решают, будет ли встреча.',
  loading: 'Загружаем группы…', failed: 'Не удалось загрузить группы. Попробуйте ещё раз.', none: 'Домашние группы пока не добавлены.',
  weekdays: ['Воскресенье', 'Понедельник', 'Вторник', 'Среда', 'Четверг', 'Пятница', 'Суббота'],
  audiences: { all: 'Для всех', 'young-adults': 'Молодёжная', teens: 'Подростковая' },
  leaders: names => `Руководитель: ${names}`,
  meeting: day => `Встреча ${day}`,
  notMeeting: day => `${day} встречи не будет`,
  unknown: day => `${day}: ещё не подтверждено`,
  visit: 'Хочу прийти', name: 'Ваше имя', contact: 'Эл. почта или телефон', message: 'Сообщение (необязательно)', send: 'Отправить', sending: 'Отправляем…', cancel: 'Отмена',
  sent: 'Спасибо! Руководители группы свяжутся с вами.',
  privacy: 'Заявка придёт только руководителям этой группы.',
  yourGroup: 'Ваша домашняя группа', yourGroupIntro: 'Отметьте, будет ли встреча. Это видно на сайте вместе с вашей заметкой.',
  yes: 'Встреча будет', no: 'Встречи нет', clear: 'Сбросить', notePlaceholder: 'Например: у Павла, 19:00', save: 'Сохранить заметку', saved: 'Сохранено',
  notePublic: 'Заметка видна всем. Пожалуйста, не пишите адрес.',
}

const TEXT: Record<string, HomeGroupText> = { en, ru }
export const homeGroupText = (language: string) => TEXT[language] || en

/** "Tuesday, Dec 1" / "вторник, 1 декабря" for a YYYY-MM-DD date. */
export function meetingDay(date: string, language: string) {
  return new Date(`${date}T12:00:00Z`).toLocaleDateString(language === 'ru' ? 'ru-RU' : 'en-US', { timeZone: 'UTC', weekday: 'long', month: language === 'ru' ? 'long' : 'short', day: 'numeric' })
}
