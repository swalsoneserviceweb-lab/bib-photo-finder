import { useState } from 'react';

const principles = [
  {
    number: '01',
    title: 'Organizer-defined bib rules',
    description: 'Configure any race category, distance, unit, A–Z prefix, and bib pattern per event. Nothing is hardcoded.',
  },
  {
    number: '02',
    title: 'One photo, multiple bibs',
    description: 'Group photos can appear in every runner’s search results when multiple bibs are detected.',
  },
  {
    number: '03',
    title: 'Human review when uncertain',
    description: 'Low-confidence or unreadable bibs go to Needs Review instead of being guessed.',
  },
  {
    number: '04',
    title: 'Original photos stay safe',
    description: 'Drive imports create copies in R2. The app never renames, moves, or deletes photographer originals.',
  },
];

function App() {
  const [bib, setBib] = useState('');

  function handleSearch(event) {
    event.preventDefault();
    if (!bib.trim()) return;
    window.alert('Runner search will be available in a later milestone. Your bib entry: ' + bib.trim());
  }

  return (
    <main>
      <nav className="nav">
        <a className="brand" href="#top"><span className="brand-mark">B</span> BIB Photo Finder</a>
        <a className="github-link" href="https://github.com/swalsoneserviceweb-lab/bib-photo-finder" target="_blank" rel="noreferrer">Open source ↗</a>
      </nav>

      <section className="hero" id="top">
        <div className="eyebrow"><span className="pulse" /> OPEN-SOURCE RACE PHOTO PLATFORM</div>
        <h1>Find your race day.<br /><span>One bib at a time.</span></h1>
        <p className="hero-copy">A self-hostable photo finder that helps runners discover their event photos by bib number—even when face recognition is not enough.</p>
        <form className="search-box" onSubmit={handleSearch}>
          <label className="sr-only" htmlFor="bib-search">Enter your bib number</label>
          <input id="bib-search" value={bib} onChange={(event) => setBib(event.target.value)} placeholder="Enter your BIB number" />
          <button type="submit">Find Photos <span>→</span></button>
        </form>
        <p className="helper">Runner search is part of the planned MVP and is not active yet.</p>
        <div className="hero-tags"><span>Multi-runner photos</span><span>Configurable BIB formats</span><span>Self-hosted</span></div>
      </section>

      <section className="section">
        <div className="section-heading">
          <div className="eyebrow">BUILT FOR REAL RACE CONDITIONS</div>
          <h2>Designed around the way races work.</h2>
          <p>Flexible event rules, careful recognition, and a review process organizers can trust.</p>
        </div>
        <div className="principle-grid">
          {principles.map((item) => (
            <article className="principle-card" key={item.number}>
              <span className="card-number">{item.number}</span>
              <h3>{item.title}</h3>
              <p>{item.description}</p>
            </article>
          ))}
        </div>
      </section>

      <footer>
        <span> BIB Photo Finder · Early development</span>
        <a href="https://github.com/swalsoneserviceweb-lab/bib-photo-finder" target="_blank" rel="noreferrer">Contribute on GitHub ↗</a>
      </footer>
    </main>
  );
}

export default App;
