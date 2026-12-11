import type { ComponentType, ReactNode } from 'react'
declare const CalendarBrowser: ComponentType<{ load?: (path: string) => Promise<any>, eventHref?: (event: any) => string, showTimes?: boolean, actions?: ReactNode }>
export default CalendarBrowser
