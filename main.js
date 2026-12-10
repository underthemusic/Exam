'use strict';

/* =========================================================
   TexnoMarket — main.js
   Mahsulotlar manbasi: https://fakestoreapi.com/products

   Sahifalar (hash orqali ishlaydi, bitta index.html ichida):
     #/                 → Bosh sahifa
     #/katalog          → Katalog  (?cat=electronics  ?q=qidiruv  ?fav=1)
     #/mahsulot/5       → Mahsulot sahifasi
     #/savat            → Savat va buyurtma
   ========================================================= */


/* ---------- 1. SOZLAMALAR ---------- */
const API_URL = 'https://fakestoreapi.com/products';
const ORDER_URL = 'https://fakestoreapi.com/carts';   // buyurtma yuboriladigan manzil (o'z backendingiz bo'lsa shu yerni almashtirasiz)
const USD_TO_UZS = 12600;          // API narxlari dollarda — so'mga shu kurs bilan o'giriladi
const PER_PAGE = 6;                // katalogda bir sahifadagi mahsulotlar soni
const FREE_DELIVERY_FROM = 1000000; // shu summadan yuqori xaridlarda yetkazib berish bepul
const DELIVERY_PRICE = 30000;
const PROMO_CODES = { TEXNO10: 10, YANGI5: 5 }; // promo kod: chegirma foizi

// API kategoriyalari → o'zbekcha nom, URL uchun qisqa nom (slug) va ikonka
const CATEGORIES = [
    { slug: 'electronics', api: 'electronics', name: 'Elektronika', icon: 'bx-laptop' },
    { slug: 'jewelery', api: 'jewelery', name: 'Zargarlik buyumlari', icon: 'bx-diamond' },
    { slug: 'men', api: "men's clothing", name: 'Erkaklar kiyimi', icon: 'bxs-t-shirt' },
    { slug: 'women', api: "women's clothing", name: 'Ayollar kiyimi', icon: 'bx-closet' },
];

const PAY_LABELS = { card: 'Uzcard / Humo', app: 'Click / Payme', cash: 'Naqd pul' };


/* ---------- 2. YORDAMCHI FUNKSIYALAR ---------- */
const $ = (selector, root = document) => root.querySelector(selector);
const $$ = (selector, root = document) => [...root.querySelectorAll(selector)];

function load(key, fallback) {
    try {
        return JSON.parse(localStorage.getItem(key)) ?? fallback;
    } catch {
        return fallback;
    }
}

function save() {
    localStorage.setItem('tm_cart', JSON.stringify(cart));
    localStorage.setItem('tm_favs', JSON.stringify(favs));
}

// API matnlarini HTML ichiga xavfsiz qo'yish uchun
function escapeHTML(str = '') {
    return String(str).replace(/[&<>"']/g, ch => (
        { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]
    ));
}

// 1385370 → "1 385 000 so'm"
function formatPrice(sum) {
    return String(Math.round(sum)).replace(/\B(?=(\d{3})+(?!\d))/g, ' ') + " so'm";
}

// Dollar narxni so'mga o'girib, minglikka yaxlitlaymiz
const priceOf = p => Math.round(p.price * USD_TO_UZS / 1000) * 1000;
const monthly = sum => Math.ceil(sum / 12 / 100) * 100;
const clamp = (n, min, max) => Math.min(max, Math.max(min, n));

const catBySlug = slug => CATEGORIES.find(c => c.slug === slug);
const catByApi = api => CATEGORIES.find(c => c.api === api) || { slug: api, api, name: api, icon: 'bx-package' };
const inCart = id => cart.some(item => item.id === id);

function debounce(fn, ms = 250) {
    let timer;
    return (...args) => {
        clearTimeout(timer);
        timer = setTimeout(() => fn(...args), ms);
    };
}

// 4.3 → ★★★★☆ (yarim yulduzlar bilan)
function starsHTML(rate) {
    let html = '';
    for (let i = 1; i <= 5; i++) {
        const cls = rate >= i ? 'bxs-star' : rate >= i - 0.5 ? 'bxs-star-half' : 'bx-star';
        html += `<i class="bx ${cls}"></i>`;
    }
    return `<span class="stars">${html}</span>`;
}


/* ---------- 3. HOLAT (STATE) ---------- */
let products = [];
let isLoading = true;
let loadError = false;
let currentPage = 'home';
let productQty = 1;     // mahsulot sahifasidagi miqdor
let priceLimit = 0;     // eng qimmat mahsulot narxi (slider uchun)
let promo = null;       // { code, percent }

let cart = load('tm_cart', []);   // [{ id: 1, qty: 2 }, ...]
let favs = load('tm_favs', []);   // [1, 5, 9, ...]

const DEFAULT_FILTERS = { cats: [], min: null, max: null, rating: 0, query: '', fav: false, page: 1 };
const filters = { ...DEFAULT_FILTERS, sort: 'popular' };


/* ---------- 4. DOM ELEMENTLAR ---------- */
const searchInput = $('#filter');
const searchResults = $('#searchResults');
const navLinks = $('#navLinks');
const cartBadge = $('#cartCount');
const favBadge = $('#favCount');
const catalogGrid = $('#catalogGrid');
const filtersPanel = $('#filters');
const filtersBackdrop = $('#filtersBackdrop');
const minInput = $('#minPrice');
const maxInput = $('#maxPrice');
const priceRange = $('#priceRange');
const sortSelect = $('#sortSelect');
const orderForm = $('#orderForm');
const promoInput = $('#promoInput');
const toastEl = $('#toast');
const modal = $('#modal');


/* ---------- 5. MA'LUMOTLARNI YUKLASH ---------- */
async function loadProducts() {
    isLoading = true;
    loadError = false;

    try {
        // Bir marta yuklangan mahsulotlar sessiya davomida qayta so'ralmaydi
        let data = JSON.parse(sessionStorage.getItem('tm_products') || 'null');

        if (!data) {
            const res = await fetch(API_URL);
            if (!res.ok) throw new Error('Server xatosi: ' + res.status);
            data = await res.json();
            sessionStorage.setItem('tm_products', JSON.stringify(data));
        }

        // API formatini o'zimizga qulay ko'rinishga keltiramiz
        products = data.map(p => ({
            id: p.id,
            title: p.title,
            price: Number(p.price) || 0,
            description: p.description || '',
            category: p.category,
            image: p.image,
            rate: p.rating?.rate ?? 0,
            votes: p.rating?.count ?? 0,
        }));

        // Savatda API'da yo'q mahsulot qolib ketgan bo'lsa — olib tashlaymiz
        cart = cart.filter(item => products.some(p => p.id === item.id));
        save();

        isLoading = false;
        setupFilters();
        updateBadges();
        router();
    } catch (err) {
        console.error(err);
        isLoading = false;
        loadError = true;
        $$('.page').forEach(page => (page.hidden = true));
        $('#status').hidden = false;
    }
}


/* ---------- 6. ROUTER (sahifalar almashinuvi) ---------- */
function parseHash() {
    const hash = location.hash.slice(1) || '/';          // "/katalog?cat=men"
    const [path, query = ''] = hash.split('?');
    return { parts: path.split('/').filter(Boolean), params: new URLSearchParams(query) };
}

function go(hash) {
    if (location.hash === hash) router();
    else location.hash = hash;
}

function router() {
    if (loadError) return;

    const { parts, params } = parseHash();
    const pages = { katalog: 'catalog', mahsulot: 'product', savat: 'cart' };
    currentPage = pages[parts[0]] || 'home';

    $$('.page').forEach(page => (page.hidden = page.id !== 'page-' + currentPage));
    closeMenus();
    if (currentPage !== 'catalog') searchInput.value = '';

    if (currentPage === 'home') renderHome();
    if (currentPage === 'catalog') {
        applyParams(params);
        renderCatalog();
    }
    if (currentPage === 'product') renderProduct(Number(parts[1]));
    if (currentPage === 'cart') renderCart();

    updateActiveNav();
    window.scrollTo({ top: 0, behavior: 'instant' });
}

function updateActiveNav() {
    const oneCat = currentPage === 'catalog' && !filters.fav && filters.cats.length === 1 ? filters.cats[0] : null;
    $$('a', navLinks).forEach(a => a.classList.toggle('active', a.dataset.cat === oneCat));
    $('#favLink').classList.toggle('active', currentPage === 'catalog' && filters.fav);
    $('#cartLink').classList.toggle('active', currentPage === 'cart');

    const titles = { home: 'Yangi avlod texnologiyalari', catalog: 'Katalog', cart: 'Savat', product: 'Mahsulot' };
    document.title = 'TexnoMarket — ' + titles[currentPage];
}


/* ---------- 7. UMUMIY KOMPONENTLAR ---------- */
function productCard(p) {
    const cat = catByApi(p.category);
    const isFav = favs.includes(p.id);
    const badge = p.rate >= 4.5
        ? '<span class="tag tag-dark">Top reyting</span>'
        : p.votes >= 400
            ? '<span class="tag tag-dark">Xit</span>'
            : '<span class="tag">Sotuvda bor</span>';

    return `
    <article class="product-card">
        <a href="#/mahsulot/${p.id}" class="product-img">
            ${badge}
            <img src="${p.image}" alt="${escapeHTML(p.title)}" loading="lazy">
        </a>
        <button class="fav-btn ${isFav ? 'active' : ''}" data-fav="${p.id}" aria-label="Sevimlilarga qo'shish">
            <i class="bx ${isFav ? 'bxs-heart' : 'bx-heart'}"></i>
        </button>
        <div class="product-body">
            <div class="product-meta">
                <span>${cat.name}</span>
                <span class="rating"><i class="bx bxs-star"></i> ${p.rate} <small>(${p.votes})</small></span>
            </div>
            <a href="#/mahsulot/${p.id}" class="product-title">${escapeHTML(p.title)}</a>
            <div class="product-price">
                <strong>${formatPrice(priceOf(p))}</strong>
                <small>Oyiga ${formatPrice(monthly(priceOf(p)))}dan</small>
            </div>
            <div class="card-action" data-action="${p.id}">${actionBtn(p.id)}</div>
        </div>
    </article>`;
}

// Mahsulot savatda bo'lsa "Savatda", bo'lmasa "Savatga qo'shish"
function actionBtn(id) {
    return inCart(id)
        ? `<a href="#/savat" class="btn btn-soft btn-block"><i class="bx bx-check"></i> Savatda</a>`
        : `<button class="btn btn-primary btn-block" data-add="${id}"><i class="bx bx-cart-add"></i> Savatga qo'shish</button>`;
}

function skeletonCards(count) {
    return Array.from({ length: count }, () => `
    <div class="product-card">
        <div class="sk sk-img"></div>
        <div class="sk sk-line w40"></div>
        <div class="sk sk-line"></div>
        <div class="sk sk-line w60"></div>
        <div class="sk sk-btn"></div>
    </div>`).join('');
}


/* ---------- 8. BOSH SAHIFA ---------- */
function renderHome() {
    $('#categoryList').innerHTML = CATEGORIES.map(c => {
        const count = products.filter(p => p.category === c.api).length;
        return `
        <a href="#/katalog?cat=${c.slug}" class="category-card">
            <span class="category-icon"><i class="bx ${c.icon}"></i></span>
            <span>
                <b>${c.name}</b>
                <small>${isLoading ? 'Yuklanmoqda...' : count + ' ta mahsulot'}</small>
            </span>
        </a>`;
    }).join('');

    if (isLoading) {
        $('#bestsellers').innerHTML = skeletonCards(8);
        $('#heroVisual').innerHTML = '<div class="sk hero-tile-big"></div><div class="sk"></div><div class="sk"></div>';
        return;
    }

    // Eng ko'p baholangan 8 ta mahsulot
    const top = [...products].sort((a, b) => b.votes - a.votes).slice(0, 8);
    $('#bestsellers').innerHTML = top.map(productCard).join('');

    // Hero'dagi rasmlar — eng yaxshi reytingli elektronika
    let heroItems = products.filter(p => p.category === 'electronics').sort((a, b) => b.rate - a.rate);
    if (heroItems.length < 3) heroItems = top;
    const [big, ...small] = heroItems.slice(0, 3);

    $('#heroVisual').innerHTML = `
        <a href="#/mahsulot/${big.id}" class="hero-tile hero-tile-big">
            <img src="${big.image}" alt="${escapeHTML(big.title)}">
            <span class="hero-price">${formatPrice(priceOf(big))}</span>
        </a>
        ${small.map(p => `
        <a href="#/mahsulot/${p.id}" class="hero-tile">
            <img src="${p.image}" alt="${escapeHTML(p.title)}">
        </a>`).join('')}`;
}


/* ---------- 9. KATALOG ---------- */
// Mahsulotlar yuklangandan keyin bir marta: kategoriya ro'yxati va narx slideri
function setupFilters() {
    $('#catFilter').innerHTML = CATEGORIES.map(c => `
        <label class="check">
            <input type="checkbox" value="${c.slug}">
            <span>${c.name}</span>
            <small>${products.filter(p => p.category === c.api).length}</small>
        </label>`).join('');

    priceLimit = Math.ceil(Math.max(...products.map(priceOf)) / 100000) * 100000;
    priceRange.max = priceLimit;
    priceRange.step = 50000;
    priceRange.value = priceLimit;
    $('#rangeMax').textContent = formatPrice(priceLimit);
}

// URL'dagi parametrlarni filtrlarga o'tkazamiz: #/katalog?cat=men&q=jacket
function applyParams(params) {
    Object.assign(filters, DEFAULT_FILTERS);
    filters.cats = (params.get('cat') || '').split(',').filter(slug => catBySlug(slug));
    filters.query = params.get('q') || '';
    filters.fav = params.get('fav') === '1';
    searchInput.value = filters.query;
}

// Filtr o'zgarganda URL'ni ham yangilab qo'yamiz (sahifa qayta yuklanmaydi)
function syncCatalogHash() {
    const params = new URLSearchParams();
    if (filters.cats.length) params.set('cat', filters.cats.join(','));
    if (filters.query) params.set('q', filters.query);
    if (filters.fav) params.set('fav', '1');
    const query = params.toString();
    history.replaceState(null, '', '#/katalog' + (query ? '?' + query : ''));
}

function getFiltered() {
    const q = filters.query.trim().toLowerCase();

    const list = products.filter(p => {
        const cat = catByApi(p.category);
        const price = priceOf(p);
        if (filters.fav && !favs.includes(p.id)) return false;
        if (filters.cats.length && !filters.cats.includes(cat.slug)) return false;
        if (filters.min !== null && price < filters.min) return false;
        if (filters.max !== null && price > filters.max) return false;
        if (p.rate < filters.rating) return false;
        if (q && !`${p.title} ${cat.name} ${p.category}`.toLowerCase().includes(q)) return false;
        return true;
    });

    const sorters = {
        popular: (a, b) => b.votes - a.votes,
        rating: (a, b) => b.rate - a.rate,
        cheap: (a, b) => a.price - b.price,
        expensive: (a, b) => b.price - a.price,
        name: (a, b) => a.title.localeCompare(b.title),
    };
    return list.sort(sorters[filters.sort]);
}

function renderCatalog() {
    syncFilterUI();
    updateActiveNav();

    // Sarlavha va "non" yo'lagi (breadcrumb)
    let title = 'Barcha mahsulotlar';
    let crumb = 'Katalog';
    if (filters.fav) {
        title = crumb = 'Sevimli mahsulotlar';
    } else if (filters.cats.length === 1) {
        title = crumb = catBySlug(filters.cats[0]).name;
    }
    if (filters.query) title = `“${escapeHTML(filters.query)}” bo'yicha natijalar`;

    $('#catalogTitle').innerHTML = title;
    $('#catalogCrumb').innerHTML = `
        <a href="#/">Bosh sahifa</a><i class="bx bx-chevron-right"></i>
        ${crumb === 'Katalog' ? '<span>Katalog</span>' : `<a href="#/katalog">Katalog</a><i class="bx bx-chevron-right"></i><span>${crumb}</span>`}`;

    if (isLoading) {
        catalogGrid.innerHTML = skeletonCards(PER_PAGE);
        $('#catalogCount').textContent = '';
        $('#pagination').innerHTML = '';
        return;
    }

    const list = getFiltered();
    const pages = Math.max(1, Math.ceil(list.length / PER_PAGE));
    filters.page = clamp(filters.page, 1, pages);
    const start = (filters.page - 1) * PER_PAGE;

    $('#catalogCount').textContent = `(${list.length} ta mahsulot)`;

    if (list.length) {
        catalogGrid.innerHTML = list.slice(start, start + PER_PAGE).map(productCard).join('');
    } else if (filters.fav && !favs.length) {
        catalogGrid.innerHTML = `
        <div class="empty card">
            <i class="bx bx-heart"></i>
            <h3>Sevimlilar hozircha bo'sh</h3>
            <p>Yoqqan mahsulotlardagi ♡ belgisini bosing — ular shu yerda saqlanadi.</p>
            <a href="#/katalog" class="btn btn-primary">Katalogga o'tish</a>
        </div>`;
    } else {
        catalogGrid.innerHTML = `
        <div class="empty card">
            <i class="bx bx-search-alt"></i>
            <h3>Hech narsa topilmadi</h3>
            <p>Filtrlarni o'zgartirib yoki boshqa so'z bilan qidirib ko'ring.</p>
            <button class="btn btn-primary" data-reset>Filtrlarni tozalash</button>
        </div>`;
    }

    renderPagination(pages);
}

// Filtr panelidagi elementlarni holatga moslab qo'yamiz
function syncFilterUI() {
    $$('#catFilter input').forEach(input => (input.checked = filters.cats.includes(input.value)));
    if (document.activeElement !== minInput) minInput.value = filters.min ?? '';
    if (document.activeElement !== maxInput) maxInput.value = filters.max ?? '';
    priceRange.value = filters.max ?? priceLimit;
    $$('#ratingFilter .chip').forEach(chip => chip.classList.toggle('active', Number(chip.dataset.rating) === filters.rating));
    sortSelect.value = filters.sort;
}

function renderPagination(pages) {
    const box = $('#pagination');
    if (pages <= 1) {
        box.innerHTML = '';
        return;
    }

    const cur = filters.page;
    let html = `<button class="page-btn" data-page="${cur - 1}" ${cur === 1 ? 'disabled' : ''} aria-label="Oldingi"><i class="bx bx-chevron-left"></i></button>`;
    for (let i = 1; i <= pages; i++) {
        if (i === 1 || i === pages || Math.abs(i - cur) <= 1) {
            html += `<button class="page-btn ${i === cur ? 'active' : ''}" data-page="${i}">${i}</button>`;
        } else if (Math.abs(i - cur) === 2) {
            html += '<span class="page-dots">…</span>';
        }
    }
    html += `<button class="page-btn" data-page="${cur + 1}" ${cur === pages ? 'disabled' : ''} aria-label="Keyingi"><i class="bx bx-chevron-right"></i></button>`;
    box.innerHTML = html;
}

// Filtr o'zgarganda chaqiriladi
function updateCatalog() {
    filters.page = 1;
    syncCatalogHash();
    renderCatalog();
}

function resetFilters() {
    Object.assign(filters, DEFAULT_FILTERS);
    searchInput.value = '';
    updateCatalog();
}

function openFilters() {
    filtersPanel.classList.add('open');
    filtersBackdrop.hidden = false;
    document.body.classList.add('no-scroll');
}

function closeFilters() {
    filtersPanel.classList.remove('open');
    filtersBackdrop.hidden = true;
    document.body.classList.remove('no-scroll');
}


/* ---------- 10. MAHSULOT SAHIFASI ---------- */
function renderProduct(id) {
    const view = $('#productView');

    if (isLoading) {
        view.innerHTML = `
        <div class="sk sk-line w40" style="margin:24px 0 16px"></div>
        <div class="product-layout">
            <div class="sk" style="height:500px;border-radius:16px"></div>
            <div class="card buy-box">
                <div class="sk sk-line w40"></div><div class="sk sk-line"></div>
                <div class="sk sk-line w60"></div><div class="sk sk-btn"></div><div class="sk sk-btn"></div>
            </div>
        </div>`;
        return;
    }

    const p = products.find(item => item.id === id);
    if (!p) {
        view.innerHTML = `
        <div class="empty card" style="margin-top:24px">
            <i class="bx bx-package"></i>
            <h3>Mahsulot topilmadi</h3>
            <p>Bu mahsulot o'chirilgan yoki havola noto'g'ri.</p>
            <a href="#/katalog" class="btn btn-primary">Katalogga qaytish</a>
        </div>`;
        return;
    }

    productQty = 1;
    document.title = 'TexnoMarket — ' + p.title;

    const cat = catByApi(p.category);
    const isFav = favs.includes(p.id);
    const related = products.filter(item => item.category === p.category && item.id !== p.id).slice(0, 4);
    const shortTitle = p.title.length > 40 ? p.title.slice(0, 40) + '…' : p.title;

    view.innerHTML = `
    <nav class="breadcrumb">
        <a href="#/">Bosh sahifa</a><i class="bx bx-chevron-right"></i>
        <a href="#/katalog?cat=${cat.slug}">${cat.name}</a><i class="bx bx-chevron-right"></i>
        <span>${escapeHTML(shortTitle)}</span>
    </nav>

    <div class="product-layout">
        <div class="gallery card">
            <img src="${p.image}" alt="${escapeHTML(p.title)}">
        </div>

        <div class="buy-box card">
            <div class="buy-top">
                <span class="tag"><i class="bx bxs-check-circle"></i> Sotuvda bor</span>
                <span class="rating">${starsHTML(p.rate)} ${p.rate} <small>(${p.votes} ta baho)</small></span>
            </div>

            <h1>${escapeHTML(p.title)}</h1>

            <div class="buy-price">
                <strong>${formatPrice(priceOf(p))}</strong>
                <span>≈ $${p.price.toFixed(2)}</span>
            </div>
            <p class="monthly">Oyiga <b>${formatPrice(monthly(priceOf(p)))}</b>dan · 12 oyga 0% muddatli to'lov</p>

            <hr class="divider">

            <div class="qty-row">
                <span>Miqdori:</span>
                <div class="qty">
                    <button type="button" data-pqty="-1" disabled aria-label="Kamaytirish"><i class="bx bx-minus"></i></button>
                    <span id="productQty">1</span>
                    <button type="button" data-pqty="1" aria-label="Ko'paytirish"><i class="bx bx-plus"></i></button>
                </div>
            </div>

            <button class="btn btn-primary btn-lg btn-block" data-add-qty="${p.id}"><i class="bx bx-cart-add"></i> Savatga qo'shish</button>
            <div class="buy-row">
                <button class="btn btn-outline btn-lg" data-buy-now="${p.id}">Hoziroq sotib olish</button>
                <button class="btn btn-outline btn-lg btn-icon fav-big ${isFav ? 'active' : ''}" data-fav="${p.id}" aria-label="Sevimlilarga qo'shish">
                    <i class="bx ${isFav ? 'bxs-heart' : 'bx-heart'}"></i>
                </button>
            </div>

            <div class="delivery">
                <div class="delivery-box">
                    <i class="bx bxs-truck"></i>
                    <div>
                        <b>Toshkent bo'ylab yetkazib berish — ertaga</b>
                        <small>${formatPrice(FREE_DELIVERY_FROM)}dan yuqori xaridlarda bepul</small>
                    </div>
                </div>
                <div class="delivery-box">
                    <i class="bx bx-shield-quarter"></i>
                    <div>
                        <b>1 yillik rasmiy kafolat</b>
                        <small>14 kun ichida qaytarish imkoniyati</small>
                    </div>
                </div>
            </div>
        </div>
    </div>

    <div class="tabs card">
        <div class="tab-list">
            <button class="tab active" data-tab="desc">Tavsif</button>
            <button class="tab" data-tab="specs">Xususiyatlar</button>
            <button class="tab" data-tab="reviews">Sharhlar (${p.votes})</button>
        </div>

        <div class="tab-panel" data-panel="desc">
            <h3>Mahsulot haqida</h3>
            <p>${escapeHTML(p.description)}</p>
        </div>

        <div class="tab-panel" data-panel="specs" hidden>
            <h3>Asosiy ko'rsatkichlar</h3>
            <div class="table-wrap">
                <table class="specs">
                    <tr><td>Kategoriya</td><td>${cat.name}</td></tr>
                    <tr><td>Reyting</td><td>${p.rate} / 5</td></tr>
                    <tr><td>Baholar soni</td><td>${p.votes} ta</td></tr>
                    <tr><td>Narxi (so'mda)</td><td>${formatPrice(priceOf(p))}</td></tr>
                    <tr><td>Narxi (dollarda)</td><td>$${p.price.toFixed(2)}</td></tr>
                    <tr><td>Mahsulot kodi</td><td>TM-${String(p.id).padStart(5, '0')}</td></tr>
                    <tr><td>Kafolat</td><td>1 yil</td></tr>
                </table>
            </div>
        </div>

        <div class="tab-panel" data-panel="reviews" hidden>
            <div class="review-summary">
                <div class="big-rate">${p.rate}</div>
                <div>
                    ${starsHTML(p.rate)}
                    <p>${p.votes} ta xaridor ushbu mahsulotga baho bergan</p>
                </div>
            </div>
        </div>
    </div>

    ${related.length ? `
    <div class="section-head"><h2>O'xshash mahsulotlar</h2></div>
    <div class="product-grid">${related.map(productCard).join('')}</div>` : ''}`;
}


/* ---------- 11. SAVAT ---------- */
function cartDetails() {
    return cart
        .map(item => ({ ...item, p: products.find(p => p.id === item.id) }))
        .filter(item => item.p);
}

function totals() {
    const items = cartDetails();
    const count = items.reduce((sum, i) => sum + i.qty, 0);
    const subtotal = items.reduce((sum, i) => sum + priceOf(i.p) * i.qty, 0);
    const discount = promo ? Math.round(subtotal * promo.percent / 100 / 100) * 100 : 0;
    const delivery = subtotal === 0 || subtotal >= FREE_DELIVERY_FROM ? 0 : DELIVERY_PRICE;
    return { items, count, subtotal, discount, delivery, total: subtotal - discount + delivery };
}

function renderCart() {
    const box = $('#cartItems');

    if (isLoading) {
        $('#cartEmpty').hidden = true;
        $('#checkout').hidden = false;
        box.innerHTML = '<div class="cart-skeleton"><div class="sk sk-line"></div><div class="sk sk-line w60"></div><div class="sk sk-line w40"></div></div>';
        return;
    }

    const { items } = totals();
    $('#cartEmpty').hidden = items.length > 0;
    $('#checkout').hidden = items.length === 0;
    if (!items.length) return;

    box.innerHTML = items.map(({ p, qty }) => `
    <div class="cart-item">
        <a href="#/mahsulot/${p.id}" class="cart-img"><img src="${p.image}" alt="${escapeHTML(p.title)}"></a>
        <div class="cart-info">
            <span class="cart-cat">${catByApi(p.category).name}</span>
            <a href="#/mahsulot/${p.id}" class="cart-title">${escapeHTML(p.title)}</a>
            <small>1 dona: ${formatPrice(priceOf(p))}</small>
            <div class="qty">
                <button type="button" data-qty="-1" data-id="${p.id}" ${qty <= 1 ? 'disabled' : ''} aria-label="Kamaytirish"><i class="bx bx-minus"></i></button>
                <span>${qty}</span>
                <button type="button" data-qty="1" data-id="${p.id}" aria-label="Ko'paytirish"><i class="bx bx-plus"></i></button>
            </div>
        </div>
        <div class="cart-side">
            <button type="button" class="icon-btn remove" data-remove="${p.id}" aria-label="O'chirish"><i class="bx bx-trash"></i></button>
            <strong>${formatPrice(priceOf(p) * qty)}</strong>
        </div>
    </div>`).join('');

    renderSummary();
}

function renderSummary() {
    const t = totals();
    $('#summaryRows').innerHTML = `
        <div class="sum-row"><span>Mahsulotlar (${t.count} ta)</span><b>${formatPrice(t.subtotal)}</b></div>
        <div class="sum-row"><span>Chegirma${promo ? ` (${promo.code})` : ''}</span><b class="${t.discount ? 'green' : ''}">${t.discount ? '− ' + formatPrice(t.discount) : "0 so'm"}</b></div>
        <div class="sum-row"><span>Yetkazib berish</span><b class="${t.delivery ? '' : 'green'}">${t.delivery ? formatPrice(t.delivery) : 'Bepul'}</b></div>
        ${t.delivery ? `<p class="hint">Yana ${formatPrice(FREE_DELIVERY_FROM - t.subtotal)}lik xarid qiling — yetkazib berish bepul bo'ladi</p>` : ''}`;
    $('#totalSum').textContent = formatPrice(t.total);
}

function addToCart(id, qty = 1, silent = false) {
    const item = cart.find(i => i.id === id);
    if (item) item.qty = clamp(item.qty + qty, 1, 99);
    else cart.push({ id, qty });

    save();
    updateBadges(true);
    $$(`[data-action="${id}"]`).forEach(el => (el.innerHTML = actionBtn(id)));
    if (!silent) toast("Mahsulot savatga qo'shildi", { href: '#/savat', text: "Savatga o'tish" });
}

function changeQty(id, delta) {
    const item = cart.find(i => i.id === id);
    if (!item) return;
    item.qty = clamp(item.qty + delta, 1, 99);
    save();
    updateBadges();
    renderCart();
}

function removeFromCart(id) {
    cart = cart.filter(i => i.id !== id);
    save();
    updateBadges();
    renderCart();
    toast("Mahsulot savatdan o'chirildi", null, 'bx-trash');
}

function applyPromo() {
    const code = promoInput.value.trim().toUpperCase();
    const msg = $('#promoMsg');

    if (!code) {
        promo = null;
        msg.textContent = '';
    } else if (PROMO_CODES[code]) {
        promo = { code, percent: PROMO_CODES[code] };
        msg.textContent = `${code} — ${promo.percent}% chegirma qo'llandi`;
        msg.className = 'promo-msg ok';
    } else {
        promo = null;
        msg.textContent = "Bunday promo kod topilmadi";
        msg.className = 'promo-msg err';
    }
    renderSummary();
}


/* ---------- 12. SEVIMLILAR ---------- */
function toggleFav(id) {
    const wasFav = favs.includes(id);
    favs = wasFav ? favs.filter(x => x !== id) : [...favs, id];
    save();
    updateBadges();

    // Sahifadagi shu mahsulotning barcha ♡ tugmalarini yangilaymiz
    $$(`[data-fav="${id}"]`).forEach(btn => {
        btn.classList.toggle('active', !wasFav);
        $('i', btn).className = `bx ${wasFav ? 'bx-heart' : 'bxs-heart'}`;
    });

    if (wasFav) toast('Sevimlilardan olib tashlandi', null, 'bx-heart');
    else toast("Sevimlilarga qo'shildi", { href: '#/katalog?fav=1', text: "Ko'rish" }, 'bxs-heart');

    if (currentPage === 'catalog' && filters.fav) renderCatalog();
}


/* ---------- 13. BUYURTMA BERISH ---------- */
const RULES = {
    name: v => v.trim().length >= 3 || "Ism va familiyani to'liq kiriting",
    phone: v => v.replace(/\D/g, '').length === 12 || "Telefon raqamini to'liq kiriting",
    region: v => v !== '' || 'Shahar yoki viloyatni tanlang',
    address: v => v.trim().length >= 5 || 'Manzilni kiriting',
};

function setFieldError(input, message) {
    const field = input.closest('.field');
    field.classList.toggle('invalid', Boolean(message));
    $('.error', field).textContent = message || '';
}

// +998 90 123 45 67 ko'rinishida yozib boradi
function formatPhone(e) {
    let digits = e.target.value.replace(/\D/g, '');
    if (digits.startsWith('998')) digits = digits.slice(3);
    digits = digits.slice(0, 9);

    let out = '+998';
    if (digits.length > 0) out += ' ' + digits.slice(0, 2);
    if (digits.length > 2) out += ' ' + digits.slice(2, 5);
    if (digits.length > 5) out += ' ' + digits.slice(5, 7);
    if (digits.length > 7) out += ' ' + digits.slice(7, 9);
    e.target.value = out;
}

async function submitOrder(e) {
    e.preventDefault();
    if (!cart.length) return;

    // 1) Tekshiruv
    let firstInvalid = null;
    for (const [name, check] of Object.entries(RULES)) {
        const input = orderForm.elements[name];
        const result = check(input.value);
        setFieldError(input, result === true ? '' : result);
        if (result !== true && !firstInvalid) firstInvalid = input;
    }
    if (firstInvalid) {
        firstInvalid.focus();
        toast("Iltimos, ma'lumotlarni to'liq kiriting", null, 'bx-error-circle', true);
        return;
    }

    // 2) Yuborish
    const btn = $('#submitOrder');
    btn.disabled = true;
    btn.innerHTML = '<i class="bx bx-loader-alt bx-spin"></i> Yuborilmoqda...';

    const t = totals();
    const data = Object.fromEntries(new FormData(orderForm));

    try {
        // fakestoreapi buyurtmani haqiqatda saqlamaydi, faqat javob qaytaradi.
        // O'z backendingiz bo'lganda ORDER_URL ni almashtirsangiz kifoya.
        await fetch(ORDER_URL, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
                userId: 1,
                date: new Date().toISOString().slice(0, 10),
                products: cart.map(i => ({ productId: i.id, quantity: i.qty })),
            }),
        });
    } catch (err) {
        console.warn('Buyurtma serverga yuborilmadi:', err);
    }

    const orderNumber = 'TM-' + String(Date.now()).slice(-6);

    openModal(`
        <div class="modal-icon green"><i class="bx bx-check"></i></div>
        <h3>Buyurtmangiz qabul qilindi!</h3>
        <p>Operatorimiz tez orada <b>${escapeHTML(data.phone)}</b> raqamiga qo'ng'iroq qiladi.</p>
        <div class="order-info">
            <div><span>Buyurtma raqami</span><b>#${orderNumber}</b></div>
            <div><span>Mahsulotlar</span><b>${t.count} ta</b></div>
            <div><span>To'lov usuli</span><b>${PAY_LABELS[data.payment]}</b></div>
            <div><span>Jami summa</span><b>${formatPrice(t.total)}</b></div>
        </div>
        <a href="#/" class="btn btn-primary btn-block" data-close>Bosh sahifaga qaytish</a>`);

    // 3) Tozalash
    cart = [];
    promo = null;
    save();
    orderForm.reset();
    promoInput.value = '';
    $('#promoMsg').textContent = '';
    updateBadges();
    renderCart();
    btn.disabled = false;
    btn.innerHTML = 'Buyurtmani tasdiqlash <i class="bx bx-check-circle"></i>';
}


/* ---------- 14. QIDIRUV ---------- */
function searchProducts(q) {
    q = q.toLowerCase();
    return products.filter(p => `${p.title} ${catByApi(p.category).name} ${p.category}`.toLowerCase().includes(q));
}

const onSearch = debounce(() => {
    const q = searchInput.value.trim();

    // Katalog sahifasida bo'lsak — natijalar darhol pastda filtrlanadi
    if (currentPage === 'catalog') {
        filters.query = q;
        hideSearchResults();
        updateCatalog();
        return;
    }

    if (!q || isLoading) return hideSearchResults();

    const found = searchProducts(q);
    searchResults.innerHTML = found.length
        ? found.slice(0, 5).map(p => `
            <a href="#/mahsulot/${p.id}" class="search-item">
                <span class="search-thumb"><img src="${p.image}" alt=""></span>
                <span><b>${escapeHTML(p.title)}</b><small>${formatPrice(priceOf(p))}</small></span>
            </a>`).join('') +
        `<a href="#/katalog?q=${encodeURIComponent(q)}" class="search-all">Barcha natijalar (${found.length}) →</a>`
        : `<p class="search-empty">“${escapeHTML(q)}” bo'yicha hech narsa topilmadi</p>`;
    searchResults.classList.add('show');
}, 200);

function hideSearchResults() {
    searchResults.classList.remove('show');
}


/* ---------- 15. TOAST VA MODAL ---------- */
let toastTimer;
function toast(message, link = null, icon = 'bxs-check-circle', isError = false) {
    toastEl.innerHTML = `
        <i class="bx ${icon}"></i>
        <span>${message}</span>
        ${link ? `<a href="${link.href}">${link.text}</a>` : ''}`;
    toastEl.classList.toggle('error', isError);
    toastEl.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => toastEl.classList.remove('show'), 2800);
}

function openModal(html) {
    $('#modalBody').innerHTML = html;
    toastEl.classList.remove('show');
    modal.hidden = false;
    document.body.classList.add('no-scroll');
}

function closeModal() {
    modal.hidden = true;
    document.body.classList.remove('no-scroll');
}

function openCreditModal() {
    const t = totals();
    const base = t.subtotal > 0 ? t.total : 6000000;
    const plans = [3, 6, 12].map(months => `
        <div class="plan">
            <b>${months} oy</b>
            <span>0% ustama</span>
            <strong>${formatPrice(Math.ceil(base / months / 1000) * 1000)}</strong>
            <small>oyiga</small>
        </div>`).join('');

    openModal(`
        <div class="modal-icon"><i class="bx bx-credit-card"></i></div>
        <h3>Muddatli to'lov shartlari</h3>
        <p>Pasport va bank kartasi bilan 5 daqiqada rasmiylashtiring. Boshlang'ich to'lov shart emas.</p>
        <div class="plans">${plans}</div>
        <p class="small">* ${t.subtotal > 0 ? `Savatingizdagi ${formatPrice(base)} uchun hisoblandi` : `${formatPrice(base)}lik xarid misolida hisoblandi`}</p>
        <button class="btn btn-primary btn-block" data-close>Tushunarli</button>`);
}


/* ---------- 16. HEADER YORDAMCHILARI ---------- */
function updateBadges(bump = false) {
    const count = cart.reduce((sum, i) => sum + i.qty, 0);
    cartBadge.textContent = count > 99 ? '99+' : count;
    cartBadge.hidden = count === 0;
    favBadge.textContent = favs.length;
    favBadge.hidden = favs.length === 0;

    if (bump) {
        cartBadge.classList.remove('bump');
        void cartBadge.offsetWidth;   // animatsiyani qayta ishga tushirish uchun
        cartBadge.classList.add('bump');
    }
}

function toggleMenu(open = !navLinks.classList.contains('open')) {
    navLinks.classList.toggle('open', open);
    $('#burger i').className = `bx ${open ? 'bx-x' : 'bx-menu'}`;
}

function closeMenus() {
    toggleMenu(false);
    closeFilters();
    hideSearchResults();
}


/* ---------- 17. HODISALAR (EVENTS) ---------- */
function bindEvents() {
    window.addEventListener('hashchange', router);

    // Bitta umumiy click tinglovchisi (event delegation)
    document.addEventListener('click', e => {
        const t = e.target;
        let el;

        if ((el = t.closest('[data-add]'))) return addToCart(Number(el.dataset.add));

        if ((el = t.closest('[data-add-qty]'))) return addToCart(Number(el.dataset.addQty), productQty);

        if ((el = t.closest('[data-buy-now]'))) {
            addToCart(Number(el.dataset.buyNow), productQty, true);
            return go('#/savat');
        }

        if ((el = t.closest('[data-fav]'))) return toggleFav(Number(el.dataset.fav));

        if ((el = t.closest('[data-pqty]'))) {
            productQty = clamp(productQty + Number(el.dataset.pqty), 1, 99);
            $('#productQty').textContent = productQty;
            $('[data-pqty="-1"]').disabled = productQty <= 1;
            return;
        }

        if ((el = t.closest('[data-qty]'))) return changeQty(Number(el.dataset.id), Number(el.dataset.qty));

        if ((el = t.closest('[data-remove]'))) return removeFromCart(Number(el.dataset.remove));

        if ((el = t.closest('[data-tab]'))) {
            $$('[data-tab]').forEach(tab => tab.classList.toggle('active', tab === el));
            $$('[data-panel]').forEach(panel => (panel.hidden = panel.dataset.panel !== el.dataset.tab));
            return;
        }

        if ((el = t.closest('[data-page]'))) {
            filters.page = Number(el.dataset.page);
            renderCatalog();
            $('#page-catalog').scrollIntoView({ behavior: 'smooth' });
            return;
        }

        if ((el = t.closest('[data-rating]'))) {
            filters.rating = Number(el.dataset.rating);
            return updateCatalog();
        }

        if (t.closest('[data-reset]')) return resetFilters();

        if (t.closest('[data-credit]')) {
            e.preventDefault();
            return openCreditModal();
        }

        if (t.closest('[data-close]') || t === modal) return closeModal();

        // Qidiruv oynasidan tashqariga bosilsa — yopamiz
        if (!t.closest('.search')) hideSearchResults();
    });

    // Hero tugmalari
    $('#btn').addEventListener('click', () => go('#/katalog'));
    $('#credit').addEventListener('click', openCreditModal);

    // Header
    $('#burger').addEventListener('click', () => toggleMenu());
    searchInput.addEventListener('input', onSearch);
    searchInput.addEventListener('focus', () => {
        if (searchInput.value.trim() && currentPage !== 'catalog') onSearch();
    });
    searchInput.addEventListener('keydown', e => {
        if (e.key !== 'Enter') return;
        const q = searchInput.value.trim();
        searchInput.blur();
        go(q ? `#/katalog?q=${encodeURIComponent(q)}` : '#/katalog');
    });

    // Katalog filtrlari
    $('#catFilter').addEventListener('change', () => {
        filters.cats = $$('#catFilter input:checked').map(input => input.value);
        updateCatalog();
    });

    const onPriceInput = debounce(() => {
        filters.min = minInput.value === '' ? null : Number(minInput.value);
        filters.max = maxInput.value === '' ? null : Number(maxInput.value);
        updateCatalog();
    }, 400);
    minInput.addEventListener('input', onPriceInput);
    maxInput.addEventListener('input', onPriceInput);

    priceRange.addEventListener('input', () => {
        const value = Number(priceRange.value);
        filters.max = value >= priceLimit ? null : value;
        maxInput.value = filters.max ?? '';
        updateCatalog();
    });

    sortSelect.addEventListener('change', () => {
        filters.sort = sortSelect.value;
        updateCatalog();
    });

    $('#resetFilters').addEventListener('click', resetFilters);
    $('#filterToggle').addEventListener('click', openFilters);
    $('#filtersClose').addEventListener('click', closeFilters);
    filtersBackdrop.addEventListener('click', closeFilters);

    // Savat
    $('#clearCart').addEventListener('click', () => {
        cart = [];
        save();
        updateBadges();
        renderCart();
        toast('Savat tozalandi', null, 'bx-trash');
    });
    $('#promoBtn').addEventListener('click', applyPromo);
    promoInput.addEventListener('keydown', e => {
        if (e.key === 'Enter') applyPromo();
    });

    // Buyurtma formasi
    orderForm.addEventListener('submit', submitOrder);
    orderForm.addEventListener('input', e => {
        if (e.target.name in RULES) setFieldError(e.target, '');
    });
    orderForm.elements.region.addEventListener('change', e => setFieldError(e.target, ''));

    const phone = orderForm.elements.phone;
    phone.addEventListener('input', formatPhone);
    phone.addEventListener('focus', () => {
        if (!phone.value) phone.value = '+998 ';
    });

    // Xatolik bo'lsa qayta urinish
    $('#retryBtn').addEventListener('click', () => {
        $('#status').hidden = true;
        loadError = false;
        router();
        loadProducts();
    });

    // Escape tugmasi barcha ochiq oynalarni yopadi
    document.addEventListener('keydown', e => {
        if (e.key !== 'Escape') return;
        closeModal();
        closeMenus();
    });

    // Boshqa tabda savat o'zgarsa — shu yerda ham yangilanadi
    window.addEventListener('storage', e => {
        if (e.key !== 'tm_cart' && e.key !== 'tm_favs') return;
        cart = load('tm_cart', []);
        favs = load('tm_favs', []);
        updateBadges();
        if (currentPage === 'cart') renderCart();
    });
}


/* ---------- 18. ISHGA TUSHIRISH ---------- */
bindEvents();
updateBadges();
router();        // avval skeletonlar ko'rinadi
loadProducts();  // keyin API'dan mahsulotlar keladi