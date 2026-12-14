import { Link, useSearchParams } from 'react-router-dom';
import { useFetch } from '../hooks/useFetch';
import { usePageMeta } from '../hooks/usePageMeta';
import { useAuth } from '../context/AuthContext';
import { Loading, ErrorBox, Empty } from '../components/Status';
import { searchTopics } from '../utils/packages';
import { compactNumber, plural, timeAgo } from '../utils/format';

export const TopicCard = ({ topic: t }) => (
  <Link to={`/learn/${t.slug}`} className="card topic-card">
    <div className="spread">
      <h3>{t.name}</h3>
      {t.primary?.found && <span className="chip mono">v{t.primary.version}</span>}
    </div>
    {t.summary && <p>{t.summary}</p>}
    {t.primary?.deprecated && <span className="badge s-stale">Deprecated</span>}
    <div className="topic-meta faint">
      {t.primary?.weeklyDownloads != null && <span>{compactNumber(t.primary.weeklyDownloads)} downloads/week</span>}
      {t.primary?.publishedAt && <span>released {timeAgo(t.primary.publishedAt)}</span>}
      {t.alternativeCount > 0 && <span>{plural(t.alternativeCount, 'alternative')}</span>}
    </div>
  </Link>
);

const Topics = () => {
  const { user } = useAuth();
  const { data: topics, loading, error } = useFetch('/topics');
  const { data: categories } = useFetch('/topics/categories');
  const [params, setParams] = useSearchParams();
  const q = params.get('q') ?? '';
  const area = params.get('area') ?? '';
  usePageMeta("Learn what's current");

  const set = (next) =>
    setParams(Object.fromEntries(Object.entries({ q, area, ...next }).filter(([, v]) => v)), { replace: true });
  const areaName = Object.fromEntries((categories ?? []).map((c) => [c.id, c.name]));
  const shown = searchTopics(topics ?? [], q, areaName).filter((t) => !area || t.category === area);

  return (
    <>
      <header className="hero">
        <div className="spread">
          <h1>Learn what's current</h1>
          {user?.role === 'admin' && (
            <span className="row">
              <Link to="/learn/review" className="btn">
                Review queue
              </Link>
              <Link to="/learn/new" className="btn btn-primary">
                + New topic
              </Link>
            </span>
          )}
        </div>
        <p>
          The core skills for building software and working with data, kept current. Every topic shows the latest
          version, how widely it's used, the alternatives worth knowing and resources checked against what's current
          today, with every fact linked to its source.
        </p>
      </header>

      <div className="search" role="search">
        <input
          className="input"
          type="search"
          placeholder="What do you want to learn? e.g. data analytics"
          aria-label="Search topics"
          value={q}
          onChange={(e) => set({ q: e.target.value })}
        />
      </div>
      {categories && (
        <div className="area-chips" role="group" aria-label="Filter by area">
          {[{ id: '', name: 'All' }, ...categories].map((c) => (
            <button
              key={c.id}
              className={`btn btn-sm ${area === c.id ? 'btn-primary' : ''}`}
              aria-pressed={area === c.id}
              onClick={() => set({ area: c.id })}
            >
              {c.name}
            </button>
          ))}
        </div>
      )}

      {loading && !topics && <Loading />}
      {error && <ErrorBox>{error}</ErrorBox>}
      {topics && topics.length === 0 && <Empty>No topics yet.</Empty>}
      {topics &&
        categories &&
        categories.map((cat) => {
          const inCat = shown.filter((t) => t.category === cat.id);
          if (inCat.length === 0) return null;
          return (
            <section key={cat.id} className="topic-section">
              <h2 className="section-title">
                {cat.name} <span className="faint category-blurb">{cat.blurb}</span>
              </h2>
              <div className="topic-grid">
                {inCat.map((t) => (
                  <TopicCard key={t._id} topic={t} />
                ))}
              </div>
            </section>
          );
        })}

      {topics?.length > 0 && categories && shown.length === 0 && (
        <Empty>
          Nothing here about “{q}” yet. <Link to="/learn/requests">Ask us to add it.</Link>
        </Empty>
      )}

      <section className="card request-cta">
        <div>
          <h2>Don't see what you want to learn?</h2>
          <p className="faint">Request a topic or upvote what others asked for. The most-wanted topics come next.</p>
        </div>
        <Link to="/learn/requests" className="btn btn-primary">
          Request a topic
        </Link>
      </section>
    </>
  );
};

export default Topics;
