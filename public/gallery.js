const emptyGallery = () => ({ categories: ['ELW', 'Hilfeleistung'], images: [] });
const key = value => value.trim().toLocaleLowerCase('de');
const source = (image, small) => (small ? image.thumb : image.data) ||
  '/api/symbols/' + image.id + (small ? '/thumb' : '');

export function filterImages(images, category, query = '') {
  return images.filter(item => (!category || item.categories.includes(category)) &&
    key([item.title, ...item.categories].join(' ')).includes(key(query)));
}

export function changeGroup(gallery, previous, next) {
  const name = next.trim();
  if (!name || name.length > 60 || /[\x00-\x1f]/.test(name)) throw new Error('Bitte einen Namen mit bis zu 60 Zeichen eingeben.');
  if (gallery.categories.some(group => group !== previous && key(group) === key(name))) throw new Error('Diese Kategorie gibt es bereits.');
  if (!previous) {
    if (gallery.categories.length >= 100) throw new Error('Maximal 100 Kategorien möglich.');
    gallery.categories.push(name);
  } else {
    gallery.categories = gallery.categories.map(group => group === previous ? name : group);
    for (const image of gallery.images) image.categories = image.categories.map(group => group === previous ? name : group);
  }
  return name;
}

export function removeGroup(gallery, name) {
  if (gallery.images.some(item => item.categories.includes(name) && item.categories.length === 1)) {
    throw new Error('Ordne die Bilder zuerst einer weiteren Kategorie zu oder entferne sie.');
  }
  gallery.categories = gallery.categories.filter(group => group !== name);
  for (const item of gallery.images) item.categories = item.categories.filter(group => group !== name);
}

function galleryPreview(item) {
  const photo = document.createElement('img');
  photo.loading = 'lazy';
  photo.alt = '';
  photo.src = source(item, true);
  return photo;
}

function prepareJPEG(img, max, quality) {
  const canvas = document.createElement('canvas');
  const ratio = Math.min(1, max / Math.max(img.naturalWidth, img.naturalHeight));
  canvas.width = Math.max(1, Math.round(img.naturalWidth * ratio));
  canvas.height = Math.max(1, Math.round(img.naturalHeight * ratio));
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
  return canvas.toDataURL('image/jpeg', quality);
}

async function newImage(file, category) {
  if (!/^image\/(jpeg|png|webp)$/.test(file.type) || file.size > 20 * 1024 * 1024) throw new Error('Bitte JPG, PNG oder WebP mit höchstens 20 MB auswählen.');
  const img = new Image();
  img.src = URL.createObjectURL(file);
  try {
    await img.decode();
    if (!img.naturalWidth || img.naturalWidth * img.naturalHeight > 80000000) throw new Error('Bild zu groß.');
    const data = prepareJPEG(img, 2160, .9);
    if (data.length > 3400000) throw new Error('Bitte ein kleineres Bild verwenden.');
    return { title: file.name.replace(/\.[^.]+$/, '').trim().slice(0, 100) || 'Symbolbild',
      categories: [category], data, thumb: prepareJPEG(img, 360, .78) };
  } finally { URL.revokeObjectURL(img.src); }
}

async function imageHash(data) {
  if (!globalThis.crypto?.subtle) return null;
  const bytes = Uint8Array.from(atob(data.split(',')[1]), c => c.charCodeAt(0));
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  return Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, '0')).join('');
}

export function importPack(target, pack) {
  if (pack?.format !== 'EinsatzPost-1' || !Array.isArray(pack.categories) || !Array.isArray(pack.images) ||
      pack.categories.length > 100 || pack.images.length > 200) throw new Error('Kein gültiges EinsatzPost-Bildpaket.');
  const result = { categories: [...target.categories], images: [...target.images] };
  for (const group of pack.categories) {
    if (typeof group !== 'string') throw new Error('Ungültiger Kategoriename.');
    if (!result.categories.some(name => key(name) === key(group))) changeGroup(result, '', group);
  }
  for (const item of pack.images) {
    if (!item || typeof item.title !== 'string' || !item.title.trim() || item.title.length > 100 ||
        !Array.isArray(item.categories) || !item.categories.length || item.categories.length > 100 ||
        ![item.data, item.thumb].every(url => typeof url === 'string' && /^data:image\/jpeg;base64,\/9j\//.test(url)) ||
        item.data.length > 3400000 || item.thumb.length > 220000) throw new Error('Ungültiges Bild im Paket.');
    const tags = item.categories.map(group => result.categories.find(name => typeof group === 'string' && key(group) === key(name)));
    if (tags.includes(undefined)) throw new Error('Unbekannte Bildkategorie.');
    if (result.images.some(old => old.data === item.data || (old.id && old.id === item.id))) continue;
    result.images.push({ title: item.title.trim(), categories: [...new Set(tags)], data: item.data, thumb: item.thumb });
  }
  if (result.images.length > 200) throw new Error('Maximal 200 Symbolbilder möglich.');
  return result;
}

export function setupGallery($, selectImage) {
  let catalog = emptyGallery(), draft, importing = false, selection;
  const dialog = $('gallery-dialog'), filter = $('gallery-filter'), query = $('gallery-query');
  const grid = $('gallery-grid'), status = $('gallery-status'), group = $('gallery-group');
  const controls = $('gallery-controls'), nameInput = $('gallery-name');
  const message = (value, error = false) => {
    $('gallery-message').textContent = value;
    $('gallery-message').classList.toggle('error', error);
  };

  function showTiles() {
    const matches = filterImages(catalog.images, filter.value, query.value);
    status.textContent = !catalog.images.length ? 'Noch keine Symbolbilder. In den Team-Einstellungen kannst du Bilder hinzufügen.' :
      !matches.length ? 'Keine passenden Bilder gefunden.' : matches.length === 1 ? '1 Bild' : matches.length + ' Bilder';
    grid.replaceChildren(...matches.map(item => {
      const tile = document.createElement('button');
      tile.type = 'button';
      tile.className = 'gallery-tile';
      const title = document.createElement('strong');
      title.textContent = item.title;
      tile.append(galleryPreview(item), title);
      tile.addEventListener('click', async () => {
        if (selection) return;
        const request = new AbortController();
        selection = request;
        grid.setAttribute('aria-busy', 'true');
        filter.disabled = query.disabled = true;
        status.textContent = 'Bild wird geladen …';
        try {
          const response = await fetch(source(item, false), { signal: request.signal });
          if (!response.ok) throw new Error('Missing image');
          const blob = await response.blob();
          if (request.signal.aborted) return;
          await selectImage(blob, item.title, request.signal);
          if (!request.signal.aborted) dialog.close();
        } catch {
          if (!request.signal.aborted) status.textContent = 'Bild konnte nicht geladen werden. Bitte erneut versuchen oder die Seite neu laden.';
        } finally {
          if (selection === request) {
            selection = null;
            filter.disabled = query.disabled = false;
            grid.removeAttribute('aria-busy');
          }
        }
      });
      return tile;
    }));
  }
  $('open-gallery').addEventListener('click', () => {
    query.value = '';
    filter.replaceChildren(new Option('Alle Kategorien', ''), ...catalog.categories.map(name =>
      new Option(name + ' (' + filterImages(catalog.images, name).length + ')', name)));
    showTiles();
    dialog.showModal();
  });
  $('close-gallery').addEventListener('click', () => dialog.close());
  dialog.addEventListener('close', () => selection?.abort());
  filter.addEventListener('change', showTiles);
  query.addEventListener('input', showTiles);

  function adminRow(item) {
    const row = document.createElement('div'), fields = document.createElement('div');
    row.className = 'gallery-row';
    const title = document.createElement('input');
    title.maxLength = 100;
    title.value = item.title;
    title.setAttribute('aria-label', 'Bildtitel');
    title.addEventListener('input', () => { item.title = title.value; });
    const tags = document.createElement('details'), summary = document.createElement('summary');
    tags.className = 'gallery-tags';
    summary.textContent = item.categories.join(' · ');
    tags.append(summary);
    for (const name of draft.categories) {
      const label = document.createElement('label'), box = document.createElement('input');
      box.type = 'checkbox';
      box.checked = item.categories.includes(name);
      box.addEventListener('change', () => {
        if (!box.checked && item.categories.length === 1) {
          box.checked = true;
          return message('Mindestens eine Kategorie pro Bild auswählen.', true);
        }
        item.categories = box.checked ? [...item.categories, name] : item.categories.filter(tag => tag !== name);
        summary.textContent = item.categories.join(' · ');
        if (!item.categories.includes(group.value)) renderAdmin(group.value);
        message('');
      });
      label.append(box, name);
      tags.append(label);
    }
    const remove = document.createElement('button');
    remove.type = 'button'; remove.className = 'text-button danger'; remove.textContent = 'Entfernen';
    remove.addEventListener('click', () => {
      if (!confirm('„' + item.title + '“ aus allen Kategorien entfernen?')) return;
      draft.images = draft.images.filter(image => image !== item);
      renderAdmin(group.value);
    });
    fields.append(title, tags);
    row.append(galleryPreview(item), fields, remove);
    return row;
  }

  function renderAdmin(selected) {
    group.replaceChildren(...draft.categories.map(name => new Option(name, name)));
    if (draft.categories.includes(selected)) group.value = selected;
    $('gallery-rename').disabled = $('gallery-delete').disabled = $('gallery-files').disabled = !group.value;
    $('gallery-total').textContent = '(' + draft.images.length + ')';
    $('gallery-rows').replaceChildren(...filterImages(draft.images, group.value).map(adminRow));
  }
  group.addEventListener('change', () => { message(''); renderAdmin(group.value); });
  $('gallery-add').addEventListener('click', () => {
    try {
      renderAdmin(changeGroup(draft, '', nameInput.value));
      nameInput.value = ''; message('');
    } catch (error) { message(error.message, true); }
  });
  nameInput.addEventListener('keydown', event => {
    if (event.key === 'Enter') { event.preventDefault(); $('gallery-add').click(); }
  });
  $('gallery-rename').addEventListener('click', () => {
    const next = prompt('Neuer Kategoriename', group.value);
    if (next === null) return;
    try { renderAdmin(changeGroup(draft, group.value, next)); message(''); }
    catch (error) { message(error.message, true); }
  });
  $('gallery-delete').addEventListener('click', () => {
    if (!confirm('Kategorie „' + group.value + '“ löschen?')) return;
    try { removeGroup(draft, group.value); renderAdmin(); message(''); }
    catch (error) { message(error.message, true); }
  });

  async function addFiles(input, pack) {
    const files = [...input.files], original = draft;
    input.value = '';
    if (!files.length || importing) return;
    importing = controls.disabled = true;
    message('Bilder werden vorbereitet …');
    try {
      let next;
      if (pack) {
        if (files[0].size > 21 * 1024 * 1024) throw new Error('Das Paket ist zu groß.');
        next = importPack(draft, JSON.parse(await files[0].text()));
      } else {
        const category = group.value;
        if (!category || draft.images.length + files.length > 200) throw new Error('Bitte eine Kategorie wählen und insgesamt maximal 200 Bilder verwenden.');
        next = { categories: draft.categories, images: [...draft.images] };
        for (const file of files) {
          if (draft !== original) return;
          const item = await newImage(file, category);
          const hash = await imageHash(item.data);
          const existing = next.images.find(old => old.data === item.data || (hash && old.id === hash));
          if (!existing) next.images.push(item);
          else if (!existing.categories.includes(category)) {
            const index = next.images.indexOf(existing);
            next.images[index] = { ...existing, categories: [...existing.categories, category] };
          }
          if (pendingSize(next) > 21 * 1024 * 1024) throw new Error('Bitte weniger Bilder auf einmal hochladen.');
        }
      }
      if (draft !== original) return;
      const count = next.images.length - draft.images.length;
      draft = next;
      renderAdmin(pack ? next.images[0]?.categories[0] : group.value);
      message(count + ' neu hinzugefügt. Bitte die Einstellungen speichern.');
    } catch (error) {
      if (draft === original) message(error instanceof SyntaxError ? 'Ungültiges Paket.' : error.message, true);
    } finally { controls.disabled = importing = false; }
  }
  const pendingSize = data => data.images.reduce((n, item) => n + (item.data ? item.data.length + item.thumb.length : 0), 0);
  $('gallery-files').addEventListener('change', event => addFiles(event.target, false));
  $('gallery-import').addEventListener('change', event => addFiles(event.target, true));
  $('admin-dialog').addEventListener('close', () => {
    draft = null;
    $('gallery-rows').replaceChildren();
  });
  return {
    update(data) {
      catalog = data || emptyGallery();
      $('open-gallery').disabled = false;
      $('gallery-count').textContent = String(catalog.images.length);
    },
    edit() {
      draft = structuredClone(catalog);
      $('gallery-admin').open = false;
      nameInput.value = '';
      message('');
      renderAdmin();
    },
    read() {
      if (importing) throw new Error('Bitte warten, bis alle Bilder vorbereitet sind.');
      if (pendingSize(draft) > 21 * 1024 * 1024) throw new Error('Bitte weniger Bilder gleichzeitig speichern.');
      if (draft.images.some(item => !item.title.trim())) throw new Error('Bitte für jedes Symbolbild einen Titel vergeben.');
      return draft;
    }
  };
}
