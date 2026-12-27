'use client'

import { useEffect, useState } from 'react'

// Public sign-up pages are read by visitors, not staff, so they follow the
// visitor's browser language (with a switch) instead of the workspace setting.
// Shared by the church website and the libre.church app. Add a language by adding one entry
// here and in the server's eventRegistrationEmail.ts.
const ordinal = number => {
  const tens = number % 100
  const suffix = tens >= 11 && tens <= 13 ? 'th' : ({ 1: 'st', 2: 'nd', 3: 'rd' })[number % 10] || 'th'
  return `${number}${suffix}`
}

const en = {
  languageName: 'English',
  title: 'Sign up',
  name: 'Your name', email: 'Email', phone: 'Phone', phoneOptional: 'Phone (optional)', partySize: 'How many people are you signing up?',
  aboutYou: 'About you', whoComing: 'Who’s coming', questionsTitle: 'Questions', stay: 'Stay', payment: 'Payment',
  submit: 'Sign up', joinWaitlist: 'Join the waitlist', sending: 'Sending…',
  price: amount => `Price: ${amount} per person`,
  priceSteps: people => `Price: ${people.map((step, index) => {
    const who = index === 0 ? 'the first person' : `the ${ordinal(index + 1)}`
    const last = index === people.length - 1 && index > 0
    if (last && step.free) return `free from the ${ordinal(index + 1)} on`
    return `${step.amount} for ${who}${last ? ' and each one after' : ''}`
  }).join(', ')}.`,
  person: number => `Person ${number}`,
  coming: 'Who’s coming',
  free: 'free',
  total: (amount, people) => `Total for ${people} ${people === 1 ? 'person' : 'people'}: ${amount}`,
  spotsLeft: count => count === 1 ? '1 place left.' : `${count} places left.`,
  waitlistNotice: 'This event is full. You can join the waitlist and we will email you if a place opens up.',
  full: 'This event is full.',
  closed: 'Sign-up for this event has closed.',
  cancelled: 'This event has been cancelled.',
  opensAt: when => `Sign-up opens ${when}.`,
  payLater: 'You will see how to pay after you sign up.',
  confirmedTitle: 'You are signed up!',
  confirmedBody: (name, people) => people > 1 ? `Thank you, ${name}. You signed up ${people} people.` : `Thank you, ${name}.`,
  waitlistedTitle: 'You are on the waitlist',
  waitlistedBody: 'The event is full right now. We will email you if a place opens up.',
  reference: 'Your reference',
  amountDue: amount => `Amount due: ${amount}`,
  paymentNote: reference => `Please include ${reference} in the payment note so we can match your payment.`,
  zelleHint: 'send with your bank’s Zelle',
  payOnline: amount => `Pay ${amount} online`,
  payOnlineHint: 'Card or bank account, on Stripe’s secure page.',
  payOnlineFailed: 'Online payment could not start. Please try again, or use another way to pay.',
  testPayment: 'Test mode: no real money moves. On the payment page, use card 4242 4242 4242 4242 with any future date and any three digits.',
  leadersSee: list => `Team leaders will see your name and these answers: ${list}. Other answers go only to the event’s organizers.`,
  orPayAnotherWay: 'Or pay another way:',
  paymentDone: 'Thank you, your payment went through. A bank payment can take a few business days to clear; your sign-up is marked paid when it does.',
  paymentCancelled: 'The payment was not finished. Your sign-up is still saved: use the private link in your email to pay later.',
  enterAmount: amount => `enter ${amount}`,
  emailSent: 'We emailed you a confirmation with a private link to cancel if your plans change.',
  noEmail: 'Keep this page or the link below: it is your private link to cancel if your plans change.',
  saveLink: 'My private sign-up link',
  loadFailed: 'Could not load the sign-up form. Please refresh the page.',
  submitFailed: 'Could not send your sign-up. Please try again.',
  manageTitle: 'Your sign-up', manageLoading: 'Loading your sign-up…', manageInvalid: 'This link is not valid or the sign-up was removed.',
  statusConfirmed: 'Confirmed', statusWaitlisted: 'On the waitlist', statusCancelled: 'Cancelled',
  people: 'People', paid: 'Payment received', cancel: 'Cancel my sign-up', cancelling: 'Cancelling…',
  confirmCancel: 'Cancel this sign-up? Your place may go to someone else.', cancelledDone: 'Your sign-up is cancelled.',
}

const ru = {
  languageName: 'Русский',
  title: 'Регистрация',
  name: 'Ваше имя', email: 'Email', phone: 'Телефон', phoneOptional: 'Телефон (необязательно)', partySize: 'Сколько человек вы регистрируете?',
  aboutYou: 'О вас', whoComing: 'Кто придёт', questionsTitle: 'Вопросы', stay: 'Проживание', payment: 'Оплата',
  submit: 'Зарегистрироваться', joinWaitlist: 'Встать в лист ожидания', sending: 'Отправка…',
  price: amount => `Цена: ${amount} с человека`,
  priceSteps: people => `Цена: ${people.map((step, index) => {
    const who = index === 0 ? 'за первого человека' : `за ${index + 1}-го`
    const last = index === people.length - 1 && index > 0
    if (last && step.free) return `с ${index + 1}-го — бесплатно`
    return `${step.amount} ${who}${last ? ' и каждого следующего' : ''}`
  }).join(', ')}.`,
  person: number => `Участник ${number}`,
  coming: 'Кто придёт',
  free: 'бесплатно',
  total: (amount, people) => `Итого за ${people} чел.: ${amount}`,
  spotsLeft: count => `Осталось мест: ${count}.`,
  waitlistNotice: 'Мест нет. Вы можете встать в лист ожидания — мы напишем, если место освободится.',
  full: 'Мест нет.',
  closed: 'Регистрация на это событие закрыта.',
  cancelled: 'Это событие отменено.',
  opensAt: when => `Регистрация откроется ${when}.`,
  payLater: 'Как оплатить, вы увидите после регистрации.',
  confirmedTitle: 'Вы зарегистрированы!',
  confirmedBody: (name, people) => people > 1 ? `Спасибо, ${name}. Вы зарегистрировали ${people} чел.` : `Спасибо, ${name}.`,
  waitlistedTitle: 'Вы в листе ожидания',
  waitlistedBody: 'Сейчас мест нет. Мы напишем вам, если место освободится.',
  reference: 'Ваш номер',
  amountDue: amount => `К оплате: ${amount}`,
  paymentNote: reference => `Пожалуйста, укажите ${reference} в комментарии к платежу, чтобы мы нашли вашу оплату.`,
  zelleHint: 'через Zelle в вашем банке',
  payOnline: amount => `Оплатить ${amount} онлайн`,
  payOnlineHint: 'Картой или с банковского счёта, на защищённой странице Stripe.',
  payOnlineFailed: 'Не удалось начать онлайн-оплату. Попробуйте ещё раз или выберите другой способ.',
  testPayment: 'Тестовый режим: настоящие деньги не списываются. На странице оплаты введите карту 4242 4242 4242 4242, любую будущую дату и любые три цифры.',
  leadersSee: list => `Руководители команд увидят ваше имя и эти ответы: ${list}. Остальные ответы видят только организаторы.`,
  orPayAnotherWay: 'Или оплатите другим способом:',
  paymentDone: 'Спасибо, оплата прошла. Платёж с банковского счёта может идти несколько рабочих дней; регистрация будет отмечена как оплаченная, когда он поступит.',
  paymentCancelled: 'Оплата не завершена. Ваша регистрация сохранена: оплатить можно позже по личной ссылке из письма.',
  enterAmount: amount => `введите ${amount}`,
  emailSent: 'Мы отправили вам письмо с подтверждением и личной ссылкой для отмены.',
  noEmail: 'Сохраните эту страницу или ссылку ниже — это ваша личная ссылка для отмены.',
  saveLink: 'Моя личная ссылка на регистрацию',
  loadFailed: 'Не удалось загрузить форму регистрации. Обновите страницу.',
  submitFailed: 'Не удалось отправить регистрацию. Попробуйте ещё раз.',
  manageTitle: 'Ваша регистрация', manageLoading: 'Загрузка…', manageInvalid: 'Ссылка недействительна или регистрация удалена.',
  statusConfirmed: 'Подтверждена', statusWaitlisted: 'В листе ожидания', statusCancelled: 'Отменена',
  people: 'Человек', paid: 'Оплата получена', cancel: 'Отменить регистрацию', cancelling: 'Отмена…',
  confirmCancel: 'Отменить регистрацию? Ваше место может достаться другому человеку.', cancelledDone: 'Ваша регистрация отменена.',
}

const TEXT = { en, ru }
export const PUBLIC_LANGUAGES = Object.keys(TEXT)

export function publicText(language) {
  return TEXT[language] || en
}

const STORAGE_KEY = 'church-signup-language'

/** The visitor's language: their earlier choice, else the browser's, else English. */
export function usePublicLanguage() {
  const [language, setLanguageState] = useState('en')
  useEffect(() => {
    let chosen = ''
    try { chosen = localStorage.getItem(STORAGE_KEY) || '' } catch { /* storage can be disabled */ }
    const browser = (navigator.languages || [navigator.language]).map(code => code.slice(0, 2)).find(code => TEXT[code])
    setLanguageState(TEXT[chosen] ? chosen : browser || 'en')
  }, [])
  const setLanguage = next => {
    setLanguageState(next)
    try { localStorage.setItem(STORAGE_KEY, next) } catch { /* storage can be disabled */ }
  }
  return [language, setLanguage, PUBLIC_LANGUAGES]
}
