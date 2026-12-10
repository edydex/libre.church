import Link from 'next/link'

/** The church website's header: its logo from Church settings (or its first letter) and name, then the main pages. */
export function PublicSiteHeader({ churchName, logo = null }: { churchName: string; logo?: string | null }) {
  return (
    <header className="site-header">
      <div className="site-header__inner">
        <Link className="site-brand" href="/">
          {logo
            // eslint-disable-next-line @next/next/no-img-element
            ? <img className="site-brand__logo" src={logo} alt="" />
            : <span className="site-brand__mark" aria-hidden="true">{Array.from(churchName.trim())[0]?.toLocaleUpperCase() || 'H'}</span>}
          <span><strong>{churchName}</strong></span>
        </Link>
        <nav aria-label="Main navigation">
          <Link href="/calendar">Calendar</Link>
          <Link href="/groups">Home groups</Link>
          <Link href="/sermons">Sermons</Link>
          <Link href="/songs">Songs</Link>
          <Link className="site-header__live" href="/live"><span aria-hidden="true">●</span> Listen live</Link>
        </nav>
      </div>
    </header>
  )
}
