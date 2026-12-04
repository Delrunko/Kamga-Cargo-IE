import { createContext, useCallback, useContext, useEffect, useState } from 'react';

const ViewModeUserContext = createContext('anonymous');
const VIEW_MODES = ['list', 'icons'];

export function ViewModeProvider({ userId, children }) {
  return <ViewModeUserContext.Provider value={userId || 'anonymous'}>
    {children}
  </ViewModeUserContext.Provider>;
}

export function useViewMode(screenKey, defaultMode = 'list') {
  const userId = useContext(ViewModeUserContext);
  const storageKey = `kc_view_${userId}_${screenKey}`;
  const fallback = VIEW_MODES.includes(defaultMode) ? defaultMode : 'list';
  const readMode = useCallback(() => {
    try {
      const saved = window.localStorage.getItem(storageKey);
      return VIEW_MODES.includes(saved) ? saved : fallback;
    } catch (error) {
      console.error('Lecture de la disposition impossible.', error);
      return fallback;
    }
  }, [storageKey, fallback]);
  const [view, setView] = useState(readMode);

  useEffect(() => { setView(readMode()); }, [readMode]);

  const updateView = useCallback(mode => {
    if (!VIEW_MODES.includes(mode)) return;
    setView(mode);
    try {
      window.localStorage.setItem(storageKey, mode);
    } catch (error) {
      console.error('Enregistrement de la disposition impossible.', error);
    }
  }, [storageKey]);

  return [view, updateView];
}

export function ViewToggle({ view, onChange }) {
  return <div className="item-collection__toggle" role="group" aria-label="Disposition de la collection">
    <button type="button" className={view === 'list' ? 'is-active' : 'sec'}
      aria-label="Afficher en liste" aria-pressed={view === 'list'} onClick={() => onChange('list')}>
      <span aria-hidden="true">☷</span> Liste
    </button>
    <button type="button" className={view === 'icons' ? 'is-active' : 'sec'}
      aria-label="Afficher en icônes" aria-pressed={view === 'icons'} onClick={() => onChange('icons')}>
      <span aria-hidden="true">▦</span> Icônes
    </button>
  </div>;
}

function CollectionItem({ index, mode, children }) {
  const moveFocus = event => {
    if (event.target !== event.currentTarget) return;
    if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return;
    event.preventDefault();
    const siblings = Array.from(event.currentTarget.parentElement.children)
      .filter(element => element.getAttribute('role') === 'listitem');
    const nextIndex = index + (event.key === 'ArrowDown' ? 1 : -1);
    siblings[nextIndex]?.focus();
  };
  return <div className={'item-collection__item item-collection__item--' + mode}
    role="listitem" tabIndex={0} onKeyDown={moveFocus}>
    {children}
  </div>;
}

export function ItemCollection({
  items,
  view,
  onViewChange,
  renderListRow,
  renderIconCard,
  getKey,
  emptyMessage = 'Aucun élément pour le moment.',
  label = 'Éléments'
}) {
  const loading = items == null;
  return <section className={'item-collection item-collection--' + view} aria-label={label} aria-busy={loading}>
    <div className="item-collection__toolbar">
      <ViewToggle view={view} onChange={onViewChange}/>
    </div>
    {loading
      ? <div className="item-collection__skeletons" role="list" aria-label="Chargement des éléments">
        {[0, 1, 2].map(index => <div className="item-collection__skeleton" role="listitem" key={index}>
          <span/><i/><i/><b/>
        </div>)}
      </div>
      : items.length === 0
        ? <p className="item-collection__empty" role="status">{emptyMessage}</p>
        : <div className="item-collection__items" role="list">
          {items.map((item, index) => <CollectionItem key={getKey(item)} index={index} mode={view}>
            {view === 'list' ? renderListRow(item) : renderIconCard(item)}
          </CollectionItem>)}
        </div>}
  </section>;
}

export function UserItemCollection({ screenKey, defaultMode = 'list', ...props }) {
  const [view, setView] = useViewMode(screenKey, defaultMode);
  return <ItemCollection {...props} view={view} onViewChange={setView}/>;
}

export function IdentityMark({ id, name, photo, className = '' }) {
  const initials = String(name || '?').trim().split(/\s+/).slice(0, 2)
    .map(part => part.slice(0, 1).toLocaleUpperCase('fr-FR')).join('') || '?';
  let hash = 0;
  for (const character of String(id || name || '')) hash = (hash * 31 + character.charCodeAt(0)) | 0;
  const colors = ['#dff1e3', '#e4edf7', '#fff0d6', '#f4e3ef', '#e7e8f7', '#e5eee8'];
  const background = colors[Math.abs(hash) % colors.length];
  return <span className={'identity-mark ' + className} style={{ '--identity-bg': background }} aria-hidden="true">
    {photo ? <img src={photo} alt=""/> : initials}
  </span>;
}
