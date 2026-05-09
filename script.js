/* ════════════════════════════════════════════════════════════════
   MEAL PLANNER — Centralised Update Architecture
   ════════════════════════════════════════════════════════════════

   DATA FLOW (single direction):
   ──────────────────────────────
   User action  →  mutate State  →  updateAll()
                                      ├─ calculateTotals()   [pure math]
                                      ├─ updateHeader()      [sticky stats bar]
                                      ├─ updateMealCards()   [per-meal sections]
                                      └─ updateNutrition()   [dashboard]

   External API:
     MealPlanner.set(meal, macro, grams)
     MealPlanner.setMeal(meal, { protein, fat, carbs, veg })
     MealPlanner.getState()
     MealPlanner.reset()
   ════════════════════════════════════════════════════════════════ */

"use strict";

/* ──────────────────────────────────────────────
   1. CONSTANTS
   ────────────────────────────────────────────── */
const MACRO_CONFIG = {
  protein: { kcalPerGram: 4,   label: "Protein",   labelAr: "بروتين"      },
  fat:     { kcalPerGram: 9,   label: "Fat",        labelAr: "دهون"        },
  carbs:   { kcalPerGram: 4,   label: "Carbs",      labelAr: "كربوهيدرات" },
  veg:     { kcalPerGram: 0.5, label: "Vegetables", labelAr: "خضروات"      },
};

const MEALS       = ["breakfast", "lunch", "dinner", "snacks"];
const MACROS      = Object.keys(MACRO_CONFIG);
const TARGET_KCAL = 1460;

/* Gram targets derived from calorie goal */
const MACRO_TARGETS = {
  protein: Math.round(TARGET_KCAL * 0.30 / 4),  // 110 g
  fat:     Math.round(TARGET_KCAL * 0.30 / 9),  //  49 g
  carbs:   Math.round(TARGET_KCAL * 0.35 / 4),  // 128 g
  veg:     400,                                   // WHO recommendation
};

/* ──────────────────────────────────────────────
   2. STATE  —  single source of truth
   ────────────────────────────────────────────── */
const State = {
  meals: {
    breakfast: { protein: 0, fat: 0, carbs: 0, veg: 0 },
    lunch:     { protein: 0, fat: 0, carbs: 0, veg: 0 },
    dinner:    { protein: 0, fat: 0, carbs: 0, veg: 0 },
    snacks:    { protein: 0, fat: 0, carbs: 0, veg: 0 },
  },
  totals: { calories: 0, protein: 0, fat: 0, carbs: 0, veg: 0 },
};

/* ──────────────────────────────────────────────
   3. DOM CACHE
   ────────────────────────────────────────────── */
const DOM = {};

function cacheDOM() {
  DOM.statConsumed  = document.querySelector('[data-stat="consumed"]');
  DOM.statRemaining = document.querySelector('[data-stat="remaining"]');
  DOM.statTarget    = document.querySelector('[data-stat="target"]');

  DOM.meals = {};
  MEALS.forEach(meal => {
    DOM.meals[meal] = {
      calBadge: document.querySelector(`[data-meal="${meal}"][data-field="cal-badge"]`),
      totalCal: document.querySelector(`[data-meal="${meal}"][data-field="total-cal"]`),
    };
    MACROS.forEach(macro => {
      const item = document.querySelector(`.meal-item[data-meal="${meal}"][data-macro="${macro}"]`);
      DOM.meals[meal][macro] = {
        valueEl: document.querySelector(`[data-meal="${meal}"][data-macro="${macro}"][data-field="grams"]`),
        trackEl: item?.querySelector(".meal-item__progress-track") ?? null,
        fillEl:  item?.querySelector(".meal-item__progress-fill")  ?? null,
      };
    });
  });

  DOM.dash = {
    ringFill: document.getElementById("ringFill"),
    calPct:   document.getElementById("dashCalPct"),
    rows: {},
  };
  ["cal","protein","fat","carbs","veg"].forEach(k => {
    DOM.dash.rows[k] = {
      fill: document.getElementById(`dashFill${cap(k)}`),
      val:  document.getElementById(`dashVal${cap(k)}`),
      chip: document.getElementById(`dashChip${cap(k)}`),
      of:   document.getElementById(`dashOf${cap(k)}`),
      sum:  document.getElementById(`sum${cap(k)}`),
    };
  });
}

/* ══════════════════════════════════════════════
   ████  CENTRAL UPDATE PIPELINE  ████
   ══════════════════════════════════════════════ */

/**
 * updateAll() — the single entry point after any state mutation.
 * Runs the full pipeline in order:
 *   calculateTotals → updateHeader → updateMealCards → updateNutrition
 */
function updateAll() {
  calculateTotals();
  updateHeader();
  updateMealCards();
  updateNutrition();
}

/* ──────────────────────────────────────────────
   STEP 1 — calculateTotals()
   Pure math: sum grams across all meals → State.totals
   ────────────────────────────────────────────── */
function calculateTotals() {
  MACROS.forEach(m => (State.totals[m] = 0));
  State.totals.calories = 0;

  MEALS.forEach(meal => {
    MACROS.forEach(macro => {
      const g = State.meals[meal][macro] || 0;
      State.totals[macro]   += g;
      State.totals.calories += g * MACRO_CONFIG[macro].kcalPerGram;
    });
  });

  State.totals.calories = Math.round(State.totals.calories);
}

/* ──────────────────────────────────────────────
   STEP 2 — updateHeader()
   Pushes consumed / remaining into sticky stats bar.
   Turns remaining cell red when over target.
   ────────────────────────────────────────────── */
function updateHeader() {
  const consumed  = State.totals.calories;
  const remaining = TARGET_KCAL - consumed;
  const overBy    = -remaining; // positive when over

  if (DOM.statTarget)    DOM.statTarget.textContent    = TARGET_KCAL;
  if (DOM.statConsumed)  DOM.statConsumed.textContent  = consumed;
  if (DOM.statRemaining) DOM.statRemaining.textContent =
    overBy > 0 ? `+${overBy}` : Math.max(0, remaining);

  const cell = DOM.statRemaining?.closest(".stat-cell");
  if (cell) {
    overBy > 0
      ? cell.style.setProperty("--green", "#B84040")
      : cell.style.removeProperty("--green");
  }
}

/* ──────────────────────────────────────────────
   STEP 3 — updateMealCards()
   Refreshes cal badges, footer totals, gram value
   boxes, and per-macro progress bars for every meal.
   ────────────────────────────────────────────── */
function updateMealCards() {
  MEALS.forEach(meal => {
    const kcal = getMealCalories(meal);
    const d    = DOM.meals[meal];

    if (d.calBadge) d.calBadge.textContent = kcal > 0 ? `${kcal} سعرة` : "— سعرة";
    if (d.totalCal) d.totalCal.textContent = kcal > 0 ? kcal : "—";

    MACROS.forEach(macro => {
      const grams = State.meals[meal][macro] || 0;
      const els   = d[macro];

      if (els.valueEl) els.valueEl.textContent = grams > 0 ? grams : "—";

      if (els.trackEl && els.fillEl) {
        const targetKcal = TARGET_KCAL * getMacroRatio(macro);
        const pct = targetKcal > 0
          ? Math.min(100, Math.round((grams * MACRO_CONFIG[macro].kcalPerGram / targetKcal) * 100))
          : 0;
        els.fillEl.style.width    = `${pct}%`;
        els.trackEl.style.opacity = grams > 0 ? "1" : "0";
      }
    });
  });
}

/* ──────────────────────────────────────────────
   STEP 4 — updateNutrition()
   Refreshes the Nutrition Dashboard:
   SVG ring, calorie bar, four macro bars, summary footer.
   ────────────────────────────────────────────── */
function updateNutrition() {
  const t = State.totals;

  /* ── Calorie ring ── */
  const calPct        = Math.min(100, Math.round((t.calories / TARGET_KCAL) * 100));
  const CIRCUMFERENCE = 2 * Math.PI * 22; // r=22 → ≈138.2
  if (DOM.dash.ringFill) {
    DOM.dash.ringFill.style.strokeDashoffset = CIRCUMFERENCE * (1 - calPct / 100);
    DOM.dash.ringFill.style.stroke =
      calPct > 100 ? "#B84040" : calPct === 100 ? "#357252" : "var(--accent)";
  }
  if (DOM.dash.calPct) DOM.dash.calPct.textContent = calPct;

  /* ── Calorie bar ── */
  _updateDashRow("cal", t.calories, TARGET_KCAL, true);

  /* ── Macro bars ── */
  _updateDashRow("protein", t.protein, MACRO_TARGETS.protein);
  _updateDashRow("fat",     t.fat,     MACRO_TARGETS.fat);
  _updateDashRow("carbs",   t.carbs,   MACRO_TARGETS.carbs);
  _updateDashRow("veg",     t.veg,     MACRO_TARGETS.veg);
}

/* Updates a single dashboard bar row */
function _updateDashRow(key, value, target, isKcal = false) {
  const pct        = target > 0 ? Math.min(110, Math.round((value / target) * 100)) : 0;
  const displayPct = Math.min(100, pct);
  const r          = DOM.dash.rows[key];
  if (!r) return;

  if (r.fill)  r.fill.style.width = `${displayPct}%`;
  if (r.val)   r.val.textContent  = value;
  if (r.of)    r.of.textContent   = `/ ${target} ${isKcal ? "kcal" : "g"}`;
  if (r.sum)   r.sum.textContent  = `${value}${isKcal ? "" : "g"}`;
  if (r.chip) {
    const [cls, lbl]    = _chipStatus(pct);
    r.chip.className    = `dash-row__chip ${cls}`;
    r.chip.textContent  = lbl;
  }
}

/* Status chip thresholds */
function _chipStatus(pct) {
  if (pct === 0)  return ["chip--empty", "—"     ];
  if (pct <  40)  return ["chip--low",   "منخفض" ];
  if (pct <= 90)  return ["chip--good",  "جيد"   ];
  if (pct <= 100) return ["chip--high",  "ممتاز" ];
                  return ["chip--over",  "تجاوز" ];
}

/* ──────────────────────────────────────────────
   HELPERS
   ────────────────────────────────────────────── */
function getMealCalories(meal) {
  return Math.round(
    MACROS.reduce((s, m) => s + (State.meals[meal][m] || 0) * MACRO_CONFIG[m].kcalPerGram, 0)
  );
}

function getMacroRatio(macro) {
  return { protein: 0.30, fat: 0.30, carbs: 0.35, veg: 0.05 }[macro] ?? 0.25;
}

function cap(s) { return s.charAt(0).toUpperCase() + s.slice(1); }

/* ──────────────────────────────────────────────
   PUBLIC API  —  window.MealPlanner
   ────────────────────────────────────────────── */
window.MealPlanner = {

  /** Set grams for one macro in one meal. */
  set(meal, macro, grams) {
    if (!State.meals[meal])   { console.warn(`Unknown meal: ${meal}`);   return; }
    if (!MACRO_CONFIG[macro]) { console.warn(`Unknown macro: ${macro}`); return; }
    State.meals[meal][macro] = Math.max(0, Number(grams) || 0);
    updateAll();
  },

  /** Set all macros for one meal at once. */
  setMeal(meal, macros = {}) {
    if (!State.meals[meal]) { console.warn(`Unknown meal: ${meal}`); return; }
    MACROS.forEach(m => {
      if (macros[m] !== undefined)
        State.meals[meal][m] = Math.max(0, Number(macros[m]) || 0);
    });
    updateAll();
  },

  /** Deep-cloned snapshot of current state. */
  getState() { return JSON.parse(JSON.stringify(State)); },

  /** Reset everything to zero. */
  reset() {
    MEALS.forEach(meal => MACROS.forEach(m => (State.meals[meal][m] = 0)));
    updateAll();
  },
};

/* ──────────────────────────────────────────────
   INIT
   ────────────────────────────────────────────── */
document.addEventListener("DOMContentLoaded", () => {
  /* ── Date display ── */
  const headerDate = document.getElementById("headerDate");
  if (headerDate) {
    headerDate.textContent = new Date().toLocaleDateString("ar-EG", {
      weekday: "long", day: "numeric", month: "long"
    });
  }

  cacheDOM();

  /* ── Restore from localStorage (before first updateAll) ── */
  const restored = Storage.load();
  if (restored.found) {
    /* Re-render all food logs */
    MEALS.forEach(meal => {
      renderFoodLog(meal);
      syncResetBtn(meal);
    });
    showRestoreBanner(restored.savedAt);
  }

  updateAll();

  /* Render saved custom meals */
  renderCustomMealsSection();

  /* ── Save indicator initial state ── */
  const ind = document.getElementById("saveIndicator");
  const lbl = document.getElementById("saveLabel");
  if (ind && lbl) {
    if (restored.found) {
      ind.className = "save-indicator saved";
      lbl.textContent = "محفوظ";
    } else {
      ind.className = "save-indicator";
      lbl.textContent = "—";
    }
  }

  /* Modal: close on overlay click */
  document.getElementById("foodModal").addEventListener("click", e => {
    if (e.target === document.getElementById("foodModal")) closeFoodModal();
  });

  /* Builder modal: close on overlay click */
  document.getElementById("builderModal").addEventListener("click", e => {
    if (e.target === document.getElementById("builderModal")) closeBuilderModal();
  });

  /* Confirm dialog: close on overlay click */
  document.getElementById("newDayConfirm").addEventListener("click", e => {
    if (e.target === document.getElementById("newDayConfirm")) closeNewDayConfirm();
  });

  /* Saved-meals picker: close on overlay click */
  document.getElementById("savedMealsPicker").addEventListener("click", e => {
    if (e.target === document.getElementById("savedMealsPicker")) closeSavedMealsPicker();
  });

  /* Keyboard: Escape closes all modals */
  document.addEventListener("keydown", e => {
    if (e.key === "Escape") {
      closeFoodModal();
      closeBuilderModal();
      closeNewDayConfirm();
      closeSavedMealsPicker();
    }
  });
});

/* ──────────────────────────────────────────────
   FOOD DATABASE
   Per 100g: calories, protein(g), fat(g), carbs(g), veg(bool)
   — فارغة، أضف أطعمتك من زر Food DB —
   ────────────────────────────────────────────── */
const foodDB = [
  // ── بروتينات ──
  { id:"f001", emoji:"🥚", nameAr:"بيضة كاملة",      nameEn:"Egg (whole)",         cal:155, protein:13,  fat:11,  carbs:1.1, isVeg:false },
  { id:"f002", emoji:"🍗", nameAr:"صدر دجاج مشوي",   nameEn:"Grilled Chicken Breast",cal:165, protein:31,  fat:3.6, carbs:0,   isVeg:false },
  { id:"f003", emoji:"🥩", nameAr:"لحم بقري مفروم",  nameEn:"Ground Beef (lean)",   cal:215, protein:26,  fat:12,  carbs:0,   isVeg:false },
  { id:"f004", emoji:"🐟", nameAr:"تونة (معلبة)",    nameEn:"Tuna (canned)",        cal:116, protein:25.5,fat:1,   carbs:0,   isVeg:false },
  { id:"f005", emoji:"🐠", nameAr:"سمك السلمون",     nameEn:"Salmon",               cal:208, protein:20,  fat:13,  carbs:0,   isVeg:false },
  { id:"f006", emoji:"🧀", nameAr:"جبن قريش",        nameEn:"Cottage Cheese",       cal:98,  protein:11,  fat:4.3, carbs:3.4, isVeg:true  },
  { id:"f007", emoji:"🥛", nameAr:"لبن (زبادي)",     nameEn:"Greek Yogurt",         cal:59,  protein:10,  fat:0.4, carbs:3.6, isVeg:true  },
  { id:"f008", emoji:"🫘", nameAr:"فاصوليا بيضاء",   nameEn:"White Beans",          cal:139, protein:9.7, fat:0.5, carbs:25,  isVeg:true  },
  { id:"f009", emoji:"🟤", nameAr:"عدس مطبوخ",       nameEn:"Lentils (cooked)",     cal:116, protein:9,   fat:0.4, carbs:20,  isVeg:true  },
  { id:"f010", emoji:"🍤", nameAr:"جمبري مطبوخ",     nameEn:"Shrimp (cooked)",      cal:99,  protein:24,  fat:0.3, carbs:0.2, isVeg:false },
  { id:"f011", emoji:"🥚", nameAr:"بياض البيض",      nameEn:"Egg Whites",           cal:52,  protein:11,  fat:0.2, carbs:0.7, isVeg:true  },
  { id:"f012", emoji:"🐄", nameAr:"لحم بقري مشوي",   nameEn:"Beef Steak",           cal:271, protein:26,  fat:17,  carbs:0,   isVeg:false },
  { id:"f013", emoji:"🍗", nameAr:"فخذ دجاج بجلد",   nameEn:"Chicken Thigh (skin)", cal:209, protein:19,  fat:13,  carbs:0,   isVeg:false },
  { id:"f014", emoji:"🐟", nameAr:"سمك البلطي",      nameEn:"Tilapia",              cal:128, protein:26,  fat:2.7, carbs:0,   isVeg:false },
  { id:"f015", emoji:"🧆", nameAr:"حمص مطبوخ",       nameEn:"Chickpeas (cooked)",   cal:164, protein:8.9, fat:2.6, carbs:27,  isVeg:true  },

  // ── كربوهيدرات ──
  { id:"c001", emoji:"🍚", nameAr:"أرز أبيض مطبوخ",  nameEn:"White Rice (cooked)",  cal:130, protein:2.7, fat:0.3, carbs:28,  isVeg:true  },
  { id:"c002", emoji:"🌾", nameAr:"شوفان مطبوخ",     nameEn:"Oats (cooked)",        cal:71,  protein:2.5, fat:1.5, carbs:12,  isVeg:true  },
  { id:"c003", emoji:"🍞", nameAr:"خبز أسمر",        nameEn:"Whole Wheat Bread",    cal:247, protein:13,  fat:4.2, carbs:41,  isVeg:true  },
  { id:"c004", emoji:"🍞", nameAr:"خبز أبيض",        nameEn:"White Bread",          cal:265, protein:9,   fat:3.2, carbs:49,  isVeg:true  },
  { id:"c005", emoji:"🍝", nameAr:"مكرونة مطبوخة",   nameEn:"Pasta (cooked)",       cal:158, protein:5.8, fat:0.9, carbs:31,  isVeg:true  },
  { id:"c006", emoji:"🥔", nameAr:"بطاطس مسلوقة",   nameEn:"Potato (boiled)",      cal:87,  protein:1.9, fat:0.1, carbs:20,  isVeg:true  },
  { id:"c007", emoji:"🍠", nameAr:"بطاطا حلوة",      nameEn:"Sweet Potato",         cal:86,  protein:1.6, fat:0.1, carbs:20,  isVeg:true  },
  { id:"c008", emoji:"🌽", nameAr:"ذرة مسلوقة",      nameEn:"Corn (boiled)",        cal:96,  protein:3.4, fat:1.5, carbs:21,  isVeg:true  },
  { id:"c009", emoji:"🟤", nameAr:"أرز بني مطبوخ",   nameEn:"Brown Rice (cooked)",  cal:112, protein:2.6, fat:0.9, carbs:23,  isVeg:true  },
  { id:"c010", emoji:"🫓", nameAr:"خبز بيتا",        nameEn:"Pita Bread",           cal:275, protein:9.1, fat:1.2, carbs:56,  isVeg:true  },
  { id:"c011", emoji:"🥣", nameAr:"كورنفليكس",       nameEn:"Cornflakes",           cal:357, protein:7.5, fat:0.9, carbs:79,  isVeg:true  },
  { id:"c012", emoji:"🥙", nameAr:"تورتيلا قمح",     nameEn:"Flour Tortilla",       cal:312, protein:8.3, fat:7.5, carbs:52,  isVeg:true  },

  // ── دهون ──
  { id:"g001", emoji:"🥑", nameAr:"أفوكادو",         nameEn:"Avocado",              cal:160, protein:2,   fat:15,  carbs:9,   isVeg:true  },
  { id:"g002", emoji:"🫒", nameAr:"زيت زيتون",       nameEn:"Olive Oil",            cal:884, protein:0,   fat:100, carbs:0,   isVeg:true  },
  { id:"g003", emoji:"🥜", nameAr:"لوز",             nameEn:"Almonds",              cal:579, protein:21,  fat:50,  carbs:22,  isVeg:true  },
  { id:"g004", emoji:"🥜", nameAr:"فول سوداني",      nameEn:"Peanuts",              cal:567, protein:26,  fat:49,  carbs:16,  isVeg:true  },
  { id:"g005", emoji:"🧈", nameAr:"زبدة",            nameEn:"Butter",               cal:717, protein:0.9, fat:81,  carbs:0.1, isVeg:true  },
  { id:"g006", emoji:"🥜", nameAr:"زبدة الفول السوداني",nameEn:"Peanut Butter",    cal:588, protein:25,  fat:50,  carbs:20,  isVeg:true  },
  { id:"g007", emoji:"🧀", nameAr:"جبنة شيدر",       nameEn:"Cheddar Cheese",       cal:402, protein:25,  fat:33,  carbs:1.3, isVeg:true  },
  { id:"g008", emoji:"🧀", nameAr:"جبنة موتزاريلا",  nameEn:"Mozzarella",           cal:280, protein:28,  fat:17,  carbs:3.1, isVeg:true  },
  { id:"g009", emoji:"🌰", nameAr:"جوز",             nameEn:"Walnuts",              cal:654, protein:15,  fat:65,  carbs:14,  isVeg:true  },
  { id:"g010", emoji:"🥥", nameAr:"زيت جوز الهند",   nameEn:"Coconut Oil",          cal:862, protein:0,   fat:100, carbs:0,   isVeg:true  },

  // ── خضروات ──
  { id:"v001", emoji:"🥦", nameAr:"بروكلي",          nameEn:"Broccoli",             cal:34,  protein:2.8, fat:0.4, carbs:7,   isVeg:true  },
  { id:"v002", emoji:"🥕", nameAr:"جزر",             nameEn:"Carrot",               cal:41,  protein:0.9, fat:0.2, carbs:10,  isVeg:true  },
  { id:"v003", emoji:"🍃", nameAr:"سبانخ",           nameEn:"Spinach",              cal:23,  protein:2.9, fat:0.4, carbs:3.6, isVeg:true  },
  { id:"v004", emoji:"🥬", nameAr:"خس",              nameEn:"Lettuce",              cal:15,  protein:1.4, fat:0.2, carbs:2.9, isVeg:true  },
  { id:"v005", emoji:"🍅", nameAr:"طماطم",           nameEn:"Tomato",               cal:18,  protein:0.9, fat:0.2, carbs:3.9, isVeg:true  },
  { id:"v006", emoji:"🫑", nameAr:"فلفل أخضر",      nameEn:"Green Bell Pepper",    cal:20,  protein:0.9, fat:0.2, carbs:4.6, isVeg:true  },
  { id:"v007", emoji:"🧅", nameAr:"بصل",             nameEn:"Onion",               cal:40,  protein:1.1, fat:0.1, carbs:9.3, isVeg:true  },
  { id:"v008", emoji:"🥒", nameAr:"خيار",            nameEn:"Cucumber",             cal:15,  protein:0.7, fat:0.1, carbs:3.6, isVeg:true  },
  { id:"v009", emoji:"🍄", nameAr:"مشروم",           nameEn:"Mushroom",             cal:22,  protein:3.1, fat:0.3, carbs:3.3, isVeg:true  },
  { id:"v010", emoji:"🧄", nameAr:"ثوم",             nameEn:"Garlic",               cal:149, protein:6.4, fat:0.5, carbs:33,  isVeg:true  },
  { id:"v011", emoji:"🥗", nameAr:"كوسا",            nameEn:"Zucchini",             cal:17,  protein:1.2, fat:0.3, carbs:3.1, isVeg:true  },
  { id:"v012", emoji:"🍆", nameAr:"باذنجان",         nameEn:"Eggplant",             cal:25,  protein:1,   fat:0.2, carbs:6,   isVeg:true  },

  // ── فواكه ──
  { id:"fr01", emoji:"🍌", nameAr:"موز",             nameEn:"Banana",               cal:89,  protein:1.1, fat:0.3, carbs:23,  isVeg:true  },
  { id:"fr02", emoji:"🍎", nameAr:"تفاح",            nameEn:"Apple",                cal:52,  protein:0.3, fat:0.2, carbs:14,  isVeg:true  },
  { id:"fr03", emoji:"🍊", nameAr:"برتقال",          nameEn:"Orange",               cal:47,  protein:0.9, fat:0.1, carbs:12,  isVeg:true  },
  { id:"fr04", emoji:"🍇", nameAr:"عنب",             nameEn:"Grapes",               cal:69,  protein:0.7, fat:0.2, carbs:18,  isVeg:true  },
  { id:"fr05", emoji:"🍓", nameAr:"فراولة",          nameEn:"Strawberry",           cal:32,  protein:0.7, fat:0.3, carbs:7.7, isVeg:true  },
  { id:"fr06", emoji:"🍉", nameAr:"بطيخ",            nameEn:"Watermelon",           cal:30,  protein:0.6, fat:0.2, carbs:7.6, isVeg:true  },
  { id:"fr07", emoji:"🥭", nameAr:"مانجو",           nameEn:"Mango",                cal:60,  protein:0.8, fat:0.4, carbs:15,  isVeg:true  },
  { id:"fr08", emoji:"🍑", nameAr:"خوخ",             nameEn:"Peach",                cal:39,  protein:0.9, fat:0.3, carbs:10,  isVeg:true  },
  { id:"fr09", emoji:"🫐", nameAr:"توت أزرق",        nameEn:"Blueberries",          cal:57,  protein:0.7, fat:0.3, carbs:14,  isVeg:true  },
  { id:"fr10", emoji:"🍋", nameAr:"ليمون",           nameEn:"Lemon",                cal:29,  protein:1.1, fat:0.3, carbs:9.3, isVeg:true  },

  // ── منتجات الألبان ──
  { id:"d001", emoji:"🥛", nameAr:"حليب كامل الدسم", nameEn:"Whole Milk",           cal:61,  protein:3.2, fat:3.3, carbs:4.8, isVeg:true  },
  { id:"d002", emoji:"🥛", nameAr:"حليب خالي الدسم", nameEn:"Skim Milk",            cal:34,  protein:3.4, fat:0.2, carbs:5,   isVeg:true  },
  { id:"d003", emoji:"🍦", nameAr:"بروتين واي",      nameEn:"Whey Protein",         cal:382, protein:75,  fat:5,   carbs:9,   isVeg:true  },

  // ── وجبات مصرية / شرق أوسطية ──
  { id:"eg01", emoji:"🧆", nameAr:"فلافل",           nameEn:"Falafel",              cal:333, protein:13,  fat:18,  carbs:32,  isVeg:true  },
  { id:"eg02", emoji:"🥙", nameAr:"شاورما دجاج",     nameEn:"Chicken Shawarma",     cal:198, protein:20,  fat:8,   carbs:12,  isVeg:false },
  { id:"eg03", emoji:"🫘", nameAr:"فول مدمس",        nameEn:"Foul Medames",         cal:110, protein:7.6, fat:0.4, carbs:20,  isVeg:true  },
  { id:"eg04", emoji:"🥙", nameAr:"كشري",            nameEn:"Koshari",              cal:140, protein:4.7, fat:2,   carbs:27,  isVeg:true  },
  { id:"eg05", emoji:"🍖", nameAr:"كباب لحم مشوي",   nameEn:"Lamb Kebab",           cal:245, protein:21,  fat:17,  carbs:1,   isVeg:false },
  { id:"eg06", emoji:"🥚", nameAr:"بيض بالطماطم",   nameEn:"Eggs with Tomatoes",   cal:122, protein:8.5, fat:8.5, carbs:3.5, isVeg:true  },
  { id:"eg07", emoji:"🥜", nameAr:"حمص بالطحينة",   nameEn:"Hummus",               cal:177, protein:8,   fat:10,  carbs:14,  isVeg:true  },
  { id:"eg08", emoji:"🥩", nameAr:"كفتة مشوية",     nameEn:"Grilled Kofta",        cal:220, protein:18,  fat:15,  carbs:2,   isVeg:false },
];

/* ──────────────────────────────────────────────
   10. FOOD LOG STATE
   Stores added food entries per meal.
   Each entry: { food, grams, id }
   ────────────────────────────────────────────── */
const FoodLog = {
  entries: { breakfast: [], lunch: [], dinner: [], snacks: [] },

  add(meal, food, grams) {
    const entry = { id: Date.now(), food, grams };
    this.entries[meal].push(entry);
    this._syncMealMacros(meal);
    renderFoodLog(meal);
    syncResetBtn(meal);
    showToast(`تمت إضافة ${food.nameAr} ✓`);
  },

  remove(meal, entryId) {
    this.entries[meal] = this.entries[meal].filter(e => e.id !== entryId);
    this._syncMealMacros(meal);
    renderFoodLog(meal);
    syncResetBtn(meal);
  },

  /* Write macro totals directly into State, then fire the central pipeline */
  _syncMealMacros(meal) {
    const totals = { protein: 0, fat: 0, carbs: 0, veg: 0 };
    this.entries[meal].forEach(({ food, grams }) => {
      const ratio = grams / 100;
      totals.protein += food.protein * ratio;
      totals.fat     += food.fat     * ratio;
      totals.carbs   += food.carbs   * ratio;
      if (food.isVeg) totals.veg += grams;
    });
    State.meals[meal].protein = Math.round(totals.protein);
    State.meals[meal].fat     = Math.round(totals.fat);
    State.meals[meal].carbs   = Math.round(totals.carbs);
    State.meals[meal].veg     = Math.round(totals.veg);
    updateAll();
  },

  /* Quiet version — updates State WITHOUT calling updateAll (used during bulk restore) */
  _syncMealMacrosQuiet(meal) {
    const totals = { protein: 0, fat: 0, carbs: 0, veg: 0 };
    this.entries[meal].forEach(({ food, grams }) => {
      const ratio = grams / 100;
      totals.protein += food.protein * ratio;
      totals.fat     += food.fat     * ratio;
      totals.carbs   += food.carbs   * ratio;
      if (food.isVeg) totals.veg += grams;
    });
    State.meals[meal].protein = Math.round(totals.protein);
    State.meals[meal].fat     = Math.round(totals.fat);
    State.meals[meal].carbs   = Math.round(totals.carbs);
    State.meals[meal].veg     = Math.round(totals.veg);
  },
};

/* ──────────────────────────────────────────────
   11. FOOD LOG RENDER
   ────────────────────────────────────────────── */
function renderFoodLog(meal) {
  const container = document.querySelector(`[data-meal="${meal}"][data-field="food-log"]`);
  if (!container) return;

  const entries = FoodLog.entries[meal];
  if (!entries.length) { container.innerHTML = ""; return; }

  const header = `<div class="food-log-header">
    <span>الأطعمة المضافة (${entries.length})</span>
  </div>`;

  container.innerHTML = header + entries.map(({ id, food, grams }) => {
    const ratio = grams / 100;
    const cal   = Math.round(food.cal     * ratio);
    const pro   = (food.protein * ratio).toFixed(1);
    const fat   = (food.fat     * ratio).toFixed(1);
    const carbs = (food.carbs   * ratio).toFixed(1);
    return `
      <div class="food-log-item">
        <div class="food-log-item__emoji">${food.emoji}</div>
        <div class="food-log-item__info">
          <div class="food-log-item__name">${food.nameEn} <span style="font-weight:400;color:var(--text-muted)">(${grams}g)</span></div>
          <div class="food-log-item__name-ar">${food.nameAr}</div>
          <div class="food-log-item__macros">بروتين ${pro}g · دهون ${fat}g · كارب ${carbs}g</div>
        </div>
        <div class="food-log-item__cal">${cal} kcal</div>
        <button class="food-log-item__remove" onclick="FoodLog.remove('${meal}', ${id})" aria-label="حذف" title="حذف هذا العنصر">✕</button>
      </div>`;
  }).join("");
}

/* ──────────────────────────────────────────────
   12. MODAL LOGIC
   ────────────────────────────────────────────── */
let _modalMeal    = null;
let _selectedFood = null;
let _activeCategory = "all";

const MEAL_LABELS = { breakfast:"الإفطار", lunch:"الغداء", dinner:"العشاء", snacks:"خفيفة" };

function openFoodModal(meal) {
  _modalMeal    = meal;
  _selectedFood = null;
  _activeCategory = "all";
  document.getElementById("foodSearchInput").value = "";
  document.getElementById("qtyInput").value = "100";
  document.getElementById("foodPreview").classList.remove("visible");
  document.getElementById("modalAddBtn").disabled = true;

  /* Update meal tag */
  const tag = document.getElementById("modalMealTag");
  tag.textContent = MEAL_LABELS[meal] || meal;
  tag.dataset.meal = meal;

  /* Reset category chips */
  document.querySelectorAll(".cat-chip").forEach(c => c.classList.remove("active"));
  document.querySelector('.cat-chip[data-cat="all"]').classList.add("active");

  /* Reset qty presets */
  updatePresetHighlight();

  renderFoodGrid(foodDB);
  document.getElementById("foodModal").classList.add("open");
  document.getElementById("foodSearchInput").focus();
}

function closeFoodModal() {
  document.getElementById("foodModal").classList.remove("open");
  _modalMeal = _selectedFood = null;
}

/* Category filter */
const FOOD_CATEGORIES = {
  protein: f => f.protein >= 10,
  carbs:   f => f.carbs >= 15,
  fat:     f => f.fat >= 8,
  veg:     f => f.isVeg,
  all:     () => true,
};

function filterByCategory(cat, btn) {
  _activeCategory = cat;
  document.querySelectorAll(".cat-chip").forEach(c => c.classList.remove("active"));
  btn.classList.add("active");
  const q = document.getElementById("foodSearchInput").value;
  filterFoods(q);
}

function filterFoods(query) {
  const q = query.trim().toLowerCase();
  let filtered = q
    ? foodDB.filter(f =>
        f.nameEn.toLowerCase().includes(q) ||
        f.nameAr.includes(q)
      )
    : foodDB;
  if (_activeCategory && _activeCategory !== "all") {
    filtered = filtered.filter(FOOD_CATEGORIES[_activeCategory] || (() => true));
  }
  renderFoodGrid(filtered);
}

/* Qty presets */
function setQty(val) {
  document.getElementById("qtyInput").value = val;
  updatePreview();
  updatePresetHighlight();
}

function updatePresetHighlight() {
  const v = parseInt(document.getElementById("qtyInput").value);
  document.querySelectorAll(".qty-preset-btn").forEach(btn => {
    const bv = parseInt(btn.textContent);
    btn.classList.toggle("active", bv === v);
  });
}

/* Toast helper */
let _toastTimer = null;
function showToast(msg) {
  const t = document.getElementById("toast");
  t.textContent = msg;
  t.classList.add("show");
  clearTimeout(_toastTimer);
  _toastTimer = setTimeout(() => t.classList.remove("show"), 2200);
}

/* Reset a single meal */
function resetMeal(meal) {
  FoodLog.entries[meal] = [];
  FoodLog._syncMealMacros(meal);
  renderFoodLog(meal);
  syncResetBtn(meal);
  showToast(`تم مسح وجبة ${MEAL_LABELS[meal] || meal} ✓`);
}

/* Show/hide the reset button based on whether the meal has entries */
function syncResetBtn(meal) {
  const btn = document.getElementById(`resetBtn-${meal}`);
  if (!btn) return;
  const hasEntries = FoodLog.entries[meal] && FoodLog.entries[meal].length > 0;
  btn.classList.toggle("visible", hasEntries);
}


/* ──────────────────────────────────────────────
   RENDER FOOD GRID
   ────────────────────────────────────────────── */
function renderFoodGrid(list) {
  const grid = document.getElementById("foodGrid");
  if (!list.length) {
    grid.innerHTML = `<div style="grid-column:span 2;text-align:center;color:var(--text-muted);font-size:.8rem;padding:20px 0">لا توجد نتائج</div>`;
    return;
  }
  grid.innerHTML = list.map(f => `
    <div class="food-card ${_selectedFood && _selectedFood.id === f.id ? 'selected' : ''}"
         onclick="selectFood('${f.id}')">
      <div class="food-card__top">
        <span class="food-card__emoji">${f.emoji}</span>
        <div>
          <div class="food-card__name">${f.nameEn}</div>
          <div class="food-card__name-ar">${f.nameAr}</div>
        </div>
      </div>
      <div class="food-card__cal">${f.cal} kcal / 100g</div>
      <div class="food-card__macros">P:${f.protein}g · F:${f.fat}g · C:${f.carbs}g</div>
    </div>`).join("");
}

function selectFood(id) {
  _selectedFood = foodDB.find(f => f.id === id) || (_fdbUserFoods && _fdbUserFoods.find(f => f.id === id)) || null;
  if (!_selectedFood) return;
  document.getElementById("modalAddBtn").disabled = false;
  /* Re-render grid using the shared filter function to stay in sync */
  filterFoods(document.getElementById("foodSearchInput").value);
  updatePreview();
}

function changeQty(delta) {
  const input = document.getElementById("qtyInput");
  input.value = Math.max(10, Math.min(2000, (parseInt(input.value) || 100) + delta));
  updatePreview();
  updatePresetHighlight();
}

function updatePreview() {
  if (!_selectedFood) return;
  const grams = Math.max(10, parseInt(document.getElementById("qtyInput").value) || 100);
  const ratio = grams / 100;
  const cal    = Math.round(_selectedFood.cal     * ratio);
  const pro    = (_selectedFood.protein * ratio).toFixed(1);
  const fat    = (_selectedFood.fat     * ratio).toFixed(1);
  const carbs  = (_selectedFood.carbs   * ratio).toFixed(1);

  const maxCal = 900;
  const proNum   = parseFloat(pro);
  const fatNum   = parseFloat(fat);
  const carbsNum = parseFloat(carbs);
  const bars = [
    { label:"سعرات",   val:`${cal} kcal`, pct: Math.min(100,(cal/maxCal)*100),         color:"var(--accent)"         },
    { label:"بروتين",  val:`${pro}g`,     pct: Math.min(100,(proNum/60)*100),           color:"var(--protein-color)"  },
    { label:"دهون",    val:`${fat}g`,     pct: Math.min(100,(fatNum/80)*100),           color:"var(--fat-color)"      },
    { label:"كارب",    val:`${carbs}g`,   pct: Math.min(100,(carbsNum/100)*100),        color:"var(--carbs-color)"    },
  ];

  document.getElementById("previewBars").innerHTML = bars.map(b => `
    <div class="food-preview__bar-row">
      <span class="food-preview__bar-label">${b.label}</span>
      <div class="food-preview__bar-track">
        <div class="food-preview__bar-fill" style="width:${b.pct}%;background:${b.color}"></div>
      </div>
      <span class="food-preview__bar-val">${b.val}</span>
    </div>`).join("");

  document.getElementById("foodPreview").classList.add("visible");
}

function confirmAddFood() {
  if (!_modalMeal || !_selectedFood) return;
  const grams = Math.max(10, parseInt(document.getElementById("qtyInput").value) || 100);
  FoodLog.add(_modalMeal, _selectedFood, grams);
  closeFoodModal();
}

/* ══════════════════════════════════════════════════════════════
   CUSTOM MEAL BUILDER
   ══════════════════════════════════════════════════════════════

   FOOD REFERENCE DATABASE — per 100g values
   Each entry: { id, emoji, nameAr, nameEn, cal, protein, fat, carbs, isVeg }
   (uses the same foodDB already declared above — no duplication)

   DATA STRUCTURES
   ───────────────
   Custom Meal:
   {
     id:          string,               // timestamp-based unique id
     name:        string,               // user-chosen name
     ingredients: [
       { foodId: string, grams: number }
     ],
     nutrition:   { calories, protein, fat, carbs }  // computed totals
   }

   CALCULATION CORE — calculateMealNutrition(meal)
   ────────────────────────────────────────────────
   proportional: 100g baseline → scale by (grams/100)
   Returns { calories, protein, fat, carbs }
   ══════════════════════════════════════════════════════════════ */

/* ─── 1. Calculation Core ─────────────────────────────────────
   Pure function — no side effects, easily unit-tested.
   meal = { ingredients: [{ foodId, grams }] }
   ──────────────────────────────────────────────────────────── */
function calculateMealNutrition(meal) {
  const foodMap = {};
  foodDB.forEach(f => (foodMap[f.id] = f));

  let calories = 0, protein = 0, fat = 0, carbs = 0;

  (meal.ingredients || []).forEach(({ foodId, grams }) => {
    const food = foodMap[foodId];
    if (!food || !grams) return;
    const ratio = grams / 100;
    calories += food.cal     * ratio;
    protein  += food.protein * ratio;
    fat      += food.fat     * ratio;
    carbs    += food.carbs   * ratio;
  });

  return {
    calories: Math.round(calories),
    protein:  Math.round(protein  * 10) / 10,
    fat:      Math.round(fat      * 10) / 10,
    carbs:    Math.round(carbs    * 10) / 10,
  };
}

/* ─── 2. Custom Meals Storage ────────────────────────────────
   Persists to localStorage under key "mealplanner_customeals_v1"
   ──────────────────────────────────────────────────────────── */
const CustomMealDB = (() => {
  const KEY = "mealplanner_customeals_v1";

  let _meals = [];  // in-memory array of custom meal objects

  function _persist() {
    try { localStorage.setItem(KEY, JSON.stringify(_meals)); } catch(_) {}
  }

  function _load() {
    try {
      const raw = localStorage.getItem(KEY);
      _meals = raw ? JSON.parse(raw) : [];
    } catch(_) { _meals = []; }
  }

  _load();   // hydrate on module init

  return {
    getAll()     { return [..._meals]; },

    save(meal) {
      /* If editing existing: replace; otherwise append */
      const idx = _meals.findIndex(m => m.id === meal.id);
      if (idx >= 0) _meals[idx] = meal;
      else          _meals.push(meal);
      _persist();
    },

    remove(id) {
      _meals = _meals.filter(m => m.id !== id);
      _persist();
    },
  };
})();

/* ─── 3. Builder Modal State ─────────────────────────────────── */
let _builderIngredients = [];   // [{ foodId, grams }] — live during editing

/* ─── Builder Tab Switching ──────────────────────────────────── */
let _builderMode = 'ingredients'; // 'ingredients' | 'manual'

function switchBuilderTab(mode) {
  _builderMode = mode;
  document.getElementById('tabIngr').classList.toggle('active', mode === 'ingredients');
  document.getElementById('tabManual').classList.toggle('active', mode === 'manual');
  document.getElementById('panelIngredients').classList.toggle('active', mode === 'ingredients');
  document.getElementById('panelManual').classList.toggle('active', mode === 'manual');
  builderUpdateSaveBtn();
}

/* ─── Manual entry: update save button state ────────────────── */
function manualUpdateSaveBtn() {
  // update cal hint
  const cal  = parseFloat(document.getElementById('manualCal').value)  || 0;
  const pro  = parseFloat(document.getElementById('manualPro').value)  || 0;
  const fat  = parseFloat(document.getElementById('manualFat').value)  || 0;
  const carb = parseFloat(document.getElementById('manualCarb').value) || 0;

  // Auto-calculate calories if all macros filled and cal field is 0
  const calcCal = Math.round(pro * 4 + fat * 9 + carb * 4);
  const hint = document.getElementById('manualCalHint');
  if ((pro || fat || carb) && !cal && calcCal > 0) {
    hint.textContent = `💡 بناءً على الماكروز = ${calcCal} سعرة`;
  } else {
    hint.textContent = 'أدخل القيم من الملصق الغذائي أو التطبيق';
  }

  builderUpdateSaveBtn();
}

/* ─── 4. Open / Close ─────────────────────────────────────────── */
function openBuilderModal() {
  _builderIngredients = [];
  _builderMode = 'ingredients';
  document.getElementById("builderMealName").value = "";
  document.getElementById("builderIngredientGrams").value = "100";
  // Reset tabs to default
  switchBuilderTab('ingredients');
  // Reset manual fields
  ['manualCal','manualPro','manualFat','manualCarb'].forEach(id => {
    document.getElementById(id).value = "";
  });
  document.getElementById('manualCalHint').textContent = 'أدخل القيم من الملصق الغذائي أو التطبيق';
  _builderRenderIngredients();
  _builderUpdateNutrition();
  builderUpdateSaveBtn();

  /* Populate ingredient select from foodDB */
  const sel = document.getElementById("builderIngredientSelect");
  sel.innerHTML = `<option value="">— اختر مكوناً —</option>`;
  foodDB.forEach(f => {
    const opt = document.createElement("option");
    opt.value       = f.id;
    opt.textContent = `${f.emoji} ${f.nameAr} (${f.cal} kcal/100g)`;
    sel.appendChild(opt);
  });

  document.getElementById("builderModal").classList.add("open");
  document.getElementById("builderMealName").focus();
}

function closeBuilderModal() {
  document.getElementById("builderModal").classList.remove("open");
}

/* ─── 5. Add Ingredient to Builder ──────────────────────────── */
function builderAddIngredient() {
  const sel   = document.getElementById("builderIngredientSelect");
  const grams = parseFloat(document.getElementById("builderIngredientGrams").value) || 0;

  if (!sel.value) { showToast("⚠️ اختر مكوناً أولاً"); return; }
  if (grams < 1)  { showToast("⚠️ أدخل كمية صحيحة"); return; }

  /* Prevent duplicates — merge instead */
  const existing = _builderIngredients.find(i => i.foodId === sel.value);
  if (existing) {
    existing.grams += grams;
  } else {
    _builderIngredients.push({ foodId: sel.value, grams });
  }

  /* Reset picker */
  sel.value = "";
  document.getElementById("builderIngredientGrams").value = "100";

  _builderRenderIngredients();
  _builderUpdateNutrition();
  builderUpdateSaveBtn();
}

/* ─── 6. Remove Ingredient ───────────────────────────────────── */
function builderRemoveIngredient(foodId) {
  _builderIngredients = _builderIngredients.filter(i => i.foodId !== foodId);
  _builderRenderIngredients();
  _builderUpdateNutrition();
  builderUpdateSaveBtn();
}

/* ─── 7. Render Builder Ingredient List ─────────────────────── */
function _builderRenderIngredients() {
  const container = document.getElementById("builderIngredientsList");
  const empty     = document.getElementById("builderEmptyState");
  const foodMap   = {};
  foodDB.forEach(f => (foodMap[f.id] = f));

  if (!_builderIngredients.length) {
    container.innerHTML = "";
    container.appendChild(empty);
    empty.style.display = "block";
    return;
  }

  empty.style.display = "none";
  container.innerHTML = _builderIngredients.map(({ foodId, grams }) => {
    const food  = foodMap[foodId];
    if (!food) return "";
    const ratio = grams / 100;
    const cal   = Math.round(food.cal * ratio);
    const pro   = (food.protein * ratio).toFixed(1);
    const fat   = (food.fat     * ratio).toFixed(1);
    const carb  = (food.carbs   * ratio).toFixed(1);
    return `
      <div class="builder-ingredient-row">
        <span class="builder-ingredient-row__emoji">${food.emoji}</span>
        <div class="builder-ingredient-row__info">
          <div class="builder-ingredient-row__name">${food.nameAr} <span style="font-weight:400;color:var(--text-muted)">(${grams}g)</span></div>
          <div class="builder-ingredient-row__macros">${cal} kcal · P${pro}g · F${fat}g · C${carb}g</div>
        </div>
        <span class="builder-ingredient-row__grams">${grams}g</span>
        <button class="builder-ingredient-row__remove"
                onclick="builderRemoveIngredient('${foodId}')" aria-label="حذف">✕</button>
      </div>`;
  }).join("");
}

/* ─── 8. Update Nutrition Preview ────────────────────────────── */
function _builderUpdateNutrition() {
  const panel = document.getElementById("builderNutritionPanel");
  if (!_builderIngredients.length) {
    panel.classList.remove("visible");
    return;
  }

  const nut = calculateMealNutrition({ ingredients: _builderIngredients });
  document.getElementById("bnCal").textContent   = nut.calories;
  document.getElementById("bnPro").textContent   = nut.protein + "g";
  document.getElementById("bnFat").textContent   = nut.fat     + "g";
  document.getElementById("bnCarbs").textContent = nut.carbs   + "g";
  panel.classList.add("visible");
}

/* ─── 9. Enable/Disable Save button ──────────────────────────── */
function builderUpdateSaveBtn() {
  const hasName = document.getElementById("builderMealName").value.trim().length > 0;
  let hasData = false;
  if (_builderMode === 'ingredients') {
    hasData = _builderIngredients.length > 0;
  } else {
    const cal  = parseFloat(document.getElementById('manualCal').value)  || 0;
    const pro  = parseFloat(document.getElementById('manualPro').value)  || 0;
    const fat  = parseFloat(document.getElementById('manualFat').value)  || 0;
    const carb = parseFloat(document.getElementById('manualCarb').value) || 0;
    hasData = (cal + pro + fat + carb) > 0;
  }
  document.getElementById("builderSaveBtn").disabled = !(hasName && hasData);
}

/* ─── 10. Save Meal → DB → add to FoodLog as composite food ─── */
function builderSaveMeal() {
  const name   = document.getElementById("builderMealName").value.trim();
  const target = document.getElementById("builderTargetMeal").value;
  if (!name) return;

  if (_builderMode === 'manual') {
    /* Manual entry path */
    const cal  = parseFloat(document.getElementById('manualCal').value)  || 0;
    const pro  = parseFloat(document.getElementById('manualPro').value)  || 0;
    const fat  = parseFloat(document.getElementById('manualFat').value)  || 0;
    const carb = parseFloat(document.getElementById('manualCarb').value) || 0;
    // Use calc if cal field is blank
    const calories = cal || Math.round(pro * 4 + fat * 9 + carb * 4);
    if ((cal + pro + fat + carb) === 0) { showToast("⚠️ أدخل قيمة واحدة على الأقل"); return; }

    const nut = { calories, protein: Math.round(pro*10)/10, fat: Math.round(fat*10)/10, carbs: Math.round(carb*10)/10 };

    /* Build a virtual food entry and add directly to FoodLog */
    const _ts = Date.now();
    const virtualFood = {
      id:      `manual_${_ts}`,
      emoji:   "🍽",
      nameEn:  name,
      nameAr:  name,
      cal:     calories,     // per 100g treated as total (grams = 100)
      protein: pro,
      fat:     fat,
      carbs:   carb,
      isVeg:   false,
    };

    /* Save to custom meals library too */
    const customMeal = {
      id:          `custom_${_ts + 1}`,
      name,
      ingredients: [{ foodId: virtualFood.id, grams: 100 }],
      nutrition:   nut,
      _manualFood: virtualFood,   // stash the virtual food for re-use
    };
    CustomMealDB.save(customMeal);
    // Also register the virtual food temporarily in foodDB so log renders
    foodDB.push(virtualFood);

    FoodLog.add(target, virtualFood, 100);

    renderCustomMealsSection();
    closeBuilderModal();
    showToast(`✓ "${name}" أضيفت إلى ${MEAL_LABELS[target] || target}`);
    return;
  }

  /* Ingredient-picker path (unchanged) */
  if (!_builderIngredients.length) return;

  const nut = calculateMealNutrition({ ingredients: _builderIngredients });

  const customMeal = {
    id:          `custom_${Date.now()}`,
    name,
    ingredients: [..._builderIngredients],
    nutrition:   nut,
  };

  CustomMealDB.save(customMeal);

  const foodMap = {};
  foodDB.forEach(f => (foodMap[f.id] = f));

  _builderIngredients.forEach(({ foodId, grams }) => {
    const food = foodMap[foodId];
    if (food) FoodLog.add(target, food, grams);
  });

  renderCustomMealsSection();
  if (document.getElementById("savedMealsPicker").classList.contains("open")) {
    _renderSavedMealsPicker();
  }
  closeBuilderModal();
  showToast(`✓ "${name}" تمت إضافتها إلى ${MEAL_LABELS[target] || target}`);
}

/* ─── 11. Add saved custom meal to a meal slot ───────────────── */
function addCustomMealToLog(customId, target) {
  const meals   = CustomMealDB.getAll();
  const meal    = meals.find(m => m.id === customId);
  if (!meal) return;

  /* ── If this is a manual-entry meal, ensure its virtual food is in foodDB ── */
  if (meal._manualFood) {
    const alreadyInDB = foodDB.some(f => f.id === meal._manualFood.id);
    if (!alreadyInDB) foodDB.push(meal._manualFood);
  }

  const foodMap = {};
  foodDB.forEach(f => (foodMap[f.id] = f));

  let added = 0;
  meal.ingredients.forEach(({ foodId, grams }) => {
    const food = foodMap[foodId];
    if (food) { FoodLog.add(target, food, grams); added++; }
  });

  if (!added) {
    showToast(`⚠️ تعذّر إضافة "${meal.name}" — قد تكون البيانات تالفة`);
    return;
  }

  showToast(`✓ "${meal.name}" أضيفت إلى ${MEAL_LABELS[target] || target}`);
}

/* ─── 12. Delete saved custom meal ──────────────────────────── */
function deleteCustomMeal(customId) {
  CustomMealDB.remove(customId);
  renderCustomMealsSection();
  /* If picker is open, refresh it live */
  if (document.getElementById("savedMealsPicker").classList.contains("open")) {
    _renderSavedMealsPicker();
  }
  showToast("🗑 تم حذف الوجبة");
}

/* ─── 13. Render Custom Meals Section ────────────────────────── */
function renderCustomMealsSection() {
  const meals   = CustomMealDB.getAll();
  const list    = document.getElementById("customMealsList");
  const empty   = document.getElementById("customMealsEmpty");
  const count   = document.getElementById("customMealsCount");

  if (count) count.textContent = `${meals.length} وجبة`;

  if (!meals.length) {
    list.innerHTML = "";
    list.appendChild(empty);
    empty.style.display = "block";
    return;
  }

  empty.style.display = "none";
  list.innerHTML = meals.map(m => {
    const ingrNames = m.ingredients.map(i => {
      const f = foodDB.find(f => f.id === i.foodId);
      return f ? `${f.nameAr} (${i.grams}g)` : "";
    }).filter(Boolean).join(" · ");

    return `
      <div class="custom-meal-card">
        <div class="custom-meal-card__info">
          <div class="custom-meal-card__name">🍽 ${m.name}</div>
          <div class="custom-meal-card__ingredients">${ingrNames}</div>
          <div class="custom-meal-card__macros">
            P${m.nutrition.protein}g · F${m.nutrition.fat}g · C${m.nutrition.carbs}g
          </div>
        </div>
        <div class="custom-meal-card__cal">${m.nutrition.calories} kcal</div>
        <div class="custom-meal-card__actions">
          <select class="builder-ingredient-select" id="addSelect-${m.id}"
                  style="width:90px;font-size:.7rem;padding:4px 6px">
            <option value="breakfast">إفطار</option>
            <option value="lunch" selected>غداء</option>
            <option value="dinner">عشاء</option>
            <option value="snacks">خفيفة</option>
          </select>
          <button class="custom-meal-card__btn custom-meal-card__btn--add"
                  onclick="addCustomMealToLog('${m.id}', document.getElementById('addSelect-${m.id}').value)">
            + أضف
          </button>
          <button class="custom-meal-card__btn custom-meal-card__btn--del"
                  onclick="deleteCustomMeal('${m.id}')">🗑</button>
        </div>
      </div>`;
  }).join("");
}

/* ══════════════════════════════════════════════════════════════ */

/* ══════════════════════════════════════════════════════════════
   13. PERSISTENCE — localStorage layer
   ══════════════════════════════════════════════════════════════

   Storage key  : "mealplanner_v1"
   Saved shape  : {
     date    : "YYYY-MM-DD",           // day this snapshot belongs to
     entries : { breakfast:[], ... },  // FoodLog.entries — food objects by id
     savedAt : ISO timestamp
   }

   Strategy
   ─────────
   • Every mutation (add / remove / resetMeal) calls Storage.save() via hook.
   • On DOMContentLoaded, Storage.load() runs BEFORE updateAll().
   • FoodLog entries reference foodDB objects by id — serialisation
     stores the id and grams only; deserialisation re-resolves them
     from foodDB so the live reference is always fresh.
   • If the saved date differs from today, a stale-data warning is shown
     but data is still loaded (user may work across midnight).
   ══════════════════════════════════════════════════════════════ */

/* ══════════════════════════════════════════════════════════════
   ADD FOOD DROPDOWN — Part 2 toggle / close helpers
   ══════════════════════════════════════════════════════════════ */
const MEALS_ALL = ["breakfast", "lunch", "dinner", "snacks"];

/** Close every open add-dropdown across all meal sections. */
function closeAllDropdowns() {
  MEALS_ALL.forEach(m => {
    const wrap = document.getElementById(`addWrap-${m}`);
    if (wrap) wrap.classList.remove("open");
  });
}

/** Toggle the add-dropdown for one meal; close others first. */
function toggleAddDropdown(meal, e) {
  if (e) { e.stopPropagation(); }
  const wrap   = document.getElementById(`addWrap-${meal}`);
  if (!wrap) return;
  const isOpen = wrap.classList.contains("open");
  closeAllDropdowns();
  if (!isOpen) {
    wrap.classList.add("open");
    _dropdownJustOpened = true;
  }
}

/* Close dropdowns when clicking outside any add-btn-wrap */
let _dropdownJustOpened = false;
document.addEventListener("click", function(e) {
  if (_dropdownJustOpened) { _dropdownJustOpened = false; return; }
  if (!e.target.closest(".add-btn-wrap")) closeAllDropdowns();
});

/* Close on Escape (capture phase so it fires before modal handlers) */
document.addEventListener("keydown", function(e) {
  if (e.key === "Escape") closeAllDropdowns();
}, true);

/**
 * Open the Custom Meal Builder pre-selected to a specific meal slot.
 * Called from the per-meal "إنشاء وجبة مركبة" dropdown item.
 */
function openBuilderModalForMeal(meal) {
  openBuilderModal();
  const sel = document.getElementById("builderTargetMeal");
  if (sel) sel.value = meal;
}

/* ══════════════════════════════════════════════════════════════
   PART 3 — REUSE CUSTOM MEALS PICKER
   ══════════════════════════════════════════════════════════════

   Feature: "My Saved Meals" quick-add option inside every meal
   section's dropdown. When the user clicks "إضافة وجبة محفوظة"
   a compact picker sheet slides up, showing all saved custom meals
   with an instant-add button.

   Flow:
     Dropdown "إضافة وجبة محفوظة" →
       openSavedMealsPicker(meal) →
         Renders picker with saved meals →
           User taps "أضف" →
             addCustomMealToLog(id, meal) →
               FoodLog.add() for each ingredient →
                 Macros + dashboard update + Storage.save()
   ══════════════════════════════════════════════════════════════ */

/** Currently targeted meal for the saved-meals picker. */
let _pickerMeal = null;

/**
 * Open the saved-meals picker sheet for a specific meal slot.
 * @param {string} meal  — "breakfast" | "lunch" | "dinner" | "snacks"
 */
function openSavedMealsPicker(meal) {
  _pickerMeal = meal;
  _renderSavedMealsPicker();
  document.getElementById("savedMealsPicker").classList.add("open");
  /* Update the picker header to show which meal we're adding to */
  const tag = document.getElementById("pickerMealTag");
  if (tag) {
    tag.textContent = MEAL_LABELS[meal] || meal;
    tag.dataset.meal = meal;
  }
}

/** Close the saved-meals picker without adding anything. */
function closeSavedMealsPicker() {
  document.getElementById("savedMealsPicker").classList.remove("open");
  _pickerMeal = null;
}

/**
 * Render the list of saved custom meals inside the picker.
 * Called every time the picker opens (ensures fresh data).
 */
function _renderSavedMealsPicker() {
  const meals    = CustomMealDB.getAll();
  const list     = document.getElementById("pickerMealList");
  const empty    = document.getElementById("pickerEmptyState");

  if (!meals.length) {
    list.innerHTML  = "";
    empty.style.display = "block";
    return;
  }

  empty.style.display = "none";
  list.innerHTML = meals.map(m => {
    /* Build a compact ingredient summary (max 3 items shown) */
    const ingrSummary = m.ingredients
      .slice(0, 3)
      .map(i => {
        const f = foodDB.find(f => f.id === i.foodId);
        return f ? `${f.emoji} ${f.nameAr} ${i.grams}g` : "";
      })
      .filter(Boolean)
      .join(" · ");
    const moreCount = m.ingredients.length > 3 ? ` +${m.ingredients.length - 3}` : "";

    return `
      <div class="picker-meal-card" id="pickerCard-${m.id}">
        <div class="picker-meal-card__body">
          <div class="picker-meal-card__name">🍽 ${m.name}</div>
          <div class="picker-meal-card__ingredients">${ingrSummary}${moreCount}</div>
          <div class="picker-meal-card__macros">
            <span class="picker-mac picker-mac--cal">${m.nutrition.calories} kcal</span>
            <span class="picker-mac picker-mac--pro">P ${m.nutrition.protein}g</span>
            <span class="picker-mac picker-mac--fat">F ${m.nutrition.fat}g</span>
            <span class="picker-mac picker-mac--carb">C ${m.nutrition.carbs}g</span>
          </div>
        </div>
        <button class="picker-add-btn" onclick="pickerAddMeal('${m.id}')" title="أضف للوجبة">
          <svg viewBox="0 0 24 24"><line x1="12" y1="5" x2="12" y2="19"/><line x1="5" y1="12" x2="19" y2="12"/></svg>
          أضف
        </button>
      </div>`;
  }).join("");
}

/**
 * Add a saved custom meal to the currently targeted meal slot.
 * Animates the card briefly to confirm, then closes the picker.
 * @param {string} customId — the custom meal's id
 */
function pickerAddMeal(customId) {
  if (!_pickerMeal) return;

  /* Visual feedback — flash the card green */
  const card = document.getElementById(`pickerCard-${customId}`);
  if (card) {
    card.classList.add("picker-meal-card--added");
    setTimeout(() => card.classList.remove("picker-meal-card--added"), 600);
  }

  addCustomMealToLog(customId, _pickerMeal);

  /* Small delay so the user sees the flash before close */
  setTimeout(closeSavedMealsPicker, 350);
}

/* ══════════════════════════════════════════════════════════════
   13. PERSISTENCE — localStorage layer
   ══════════════════════════════════════════════════════════════

   Storage key  : "mealplanner_v1"
   Saved shape  : {
     date    : "YYYY-MM-DD",           // day this snapshot belongs to
     entries : { breakfast:[], ... },  // FoodLog.entries — food objects by id
     savedAt : ISO timestamp
   }

   Strategy
   ─────────
   • Every mutation (add / remove / resetMeal) calls Storage.save() via hook.
   • On DOMContentLoaded, Storage.load() runs BEFORE updateAll().
   • FoodLog entries reference foodDB objects by id — serialisation
     stores the id and grams only; deserialisation re-resolves them
     from foodDB so the live reference is always fresh.
   • If the saved date differs from today, a stale-data warning is shown
     but data is still loaded (user may work across midnight).
   ══════════════════════════════════════════════════════════════ */

const Storage = (() => {
  const KEY = "mealplanner_v1";

  /* ── helpers ── */
  function todayStr() {
    return new Date().toLocaleDateString("ar-EG", {
      weekday: "long", year: "numeric", month: "long", day: "numeric"
    });
  }
  function todayISO() {
    const d = new Date();
    return `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,"0")}-${String(d.getDate()).padStart(2,"0")}`;
  }

  /* ── save indicator UI ── */
  let _saveTimer = null;
  function setSaveState(state, label) {
    const ind = document.getElementById("saveIndicator");
    const lbl = document.getElementById("saveLabel");
    if (!ind || !lbl) return;
    ind.className = `save-indicator ${state}`;
    lbl.textContent = label;
  }

  /* ── serialise FoodLog.entries → storable array ── */
  function serialiseEntries() {
    const out = {};
    MEALS.forEach(meal => {
      out[meal] = FoodLog.entries[meal].map(({ id, food, grams }) => ({
        eid: id,          // entry timestamp id
        fid: food.id,     // food database id
        grams,
      }));
    });
    return out;
  }

  /* ── deserialise back to FoodLog.entries ── */
  function deserialiseEntries(raw) {
    const foodMap = {};
    foodDB.forEach(f => (foodMap[f.id] = f));

    MEALS.forEach(meal => {
      const rows = raw[meal] || [];
      FoodLog.entries[meal] = rows
        .map(({ eid, fid, grams }) => {
          const food = foodMap[fid];
          if (!food) return null;                   // guard: food removed from DB
          return { id: eid, food, grams };
        })
        .filter(Boolean);
    });
  }

  /* ── public API ── */
  return {

    save() {
      setSaveState("saving", "جاري الحفظ…");
      clearTimeout(_saveTimer);
      _saveTimer = setTimeout(() => {
        try {
          const payload = {
            date:    todayISO(),
            entries: serialiseEntries(),
            savedAt: new Date().toISOString(),
          };
          localStorage.setItem(KEY, JSON.stringify(payload));
          setSaveState("saved", "تم الحفظ");
          /* Fade label after 3 s */
          setTimeout(() => setSaveState("saved", "محفوظ"), 3000);
        } catch (e) {
          /* Quota exceeded or private browsing — fail silently */
          setSaveState("", "—");
          console.warn("MealPlanner: localStorage save failed", e);
        }
      }, 400); /* debounce — batch rapid changes */
    },

    load() {
      try {
        const raw = localStorage.getItem(KEY);
        if (!raw) return { found: false };
        const payload = JSON.parse(raw);
        if (!payload || !payload.entries) return { found: false };
        deserialiseEntries(payload.entries);
        /* Re-sync macros for every meal (don't call updateAll yet — caller does it) */
        MEALS.forEach(meal => FoodLog._syncMealMacrosQuiet(meal));
        return { found: true, date: payload.date, savedAt: payload.savedAt };
      } catch (e) {
        console.warn("MealPlanner: localStorage load failed", e);
        return { found: false };
      }
    },

    clear() {
      localStorage.removeItem(KEY);
      setSaveState("", "—");
    },

    todayStr,
    todayISO,
  };
})();

/* ──────────────────────────────────────────────
   Hook Storage.save() into every mutation
   ────────────────────────────────────────────── */
const _origAdd    = FoodLog.add.bind(FoodLog);
const _origRemove = FoodLog.remove.bind(FoodLog);

FoodLog.add = function(meal, food, grams) {
  _origAdd(meal, food, grams);
  Storage.save();
};
FoodLog.remove = function(meal, entryId) {
  _origRemove(meal, entryId);
  Storage.save();
};

/* Also hook resetMeal so it saves after clearing */
const _origResetMeal = window.resetMeal;
window.resetMeal = function(meal) {
  _origResetMeal(meal);
  Storage.save();
};

/* ──────────────────────────────────────────────
   New Day — confirm dialog
   ────────────────────────────────────────────── */
function openNewDayConfirm() {
  document.getElementById("confirmNewDate").textContent = Storage.todayStr();
  document.getElementById("newDayConfirm").classList.add("open");
}

function closeNewDayConfirm() {
  document.getElementById("newDayConfirm").classList.remove("open");
}

function executeNewDay() {
  /* ── 1. Save today to history BEFORE clearing ── */
  HistoryDB.saveDay();

  /* ── 2. Clear all FoodLog entries ── */
  MEALS.forEach(meal => {
    FoodLog.entries[meal] = [];
    FoodLog._syncMealMacrosQuiet(meal);
    renderFoodLog(meal);
    syncResetBtn(meal);
  });
  /* Clear State */
  MEALS.forEach(meal => MACROS.forEach(m => (State.meals[meal][m] = 0)));
  /* Clear storage & update UI */
  Storage.clear();
  WaterState.reset();
  waterRenderBottles();
  updateAll();
  closeNewDayConfirm();
  _historyUpdateFab();
  showToast("تم حفظ يوم أمس وبدء يوم جديد 🌅");
}

/* ══════════════════════════════════════════════════════════════
   HISTORY DATABASE
   ══════════════════════════════════════════════════════════════
   Saves daily snapshots to localStorage under "mealplanner_history_v1"
   Structure: array of day objects sorted newest-first:
   {
     date:    "YYYY-MM-DD",
     dateStr: "الثلاثاء، 7 مايو 2026",
     savedAt: ISO timestamp,
     totals:  { calories, protein, fat, carbs, veg },
     water:   { ml, bottles },
     meals: {
       breakfast: { cal, items: [{nameAr, nameEn, grams, cal}] },
       lunch: ..., dinner: ..., snacks: ...
     }
   }
   ══════════════════════════════════════════════════════════════ */

const HistoryDB = (() => {
  const KEY      = "mealplanner_history_v1";
  const MAX_DAYS = 60; // keep up to 60 days

  let _days = [];

  function _load() {
    try {
      const raw = localStorage.getItem(KEY);
      _days = raw ? JSON.parse(raw) : [];
      if (!Array.isArray(_days)) _days = [];
    } catch(e) { _days = []; }
  }

  function _persist() {
    try { localStorage.setItem(KEY, JSON.stringify(_days)); } catch(e) {}
  }

  _load(); // hydrate immediately

  return {

    getAll() { return [..._days]; },

    saveDay() {
      /* Build snapshot from current State + FoodLog */
      const t = State.totals;

      /* Skip if nothing was logged today */
      const hasData = MEALS.some(m => FoodLog.entries[m].length > 0);
      if (!hasData) return;

      const dateISO = Storage.todayISO();

      /* Replace if same date already saved (e.g. user pressed "new day" twice) */
      _days = _days.filter(d => d.date !== dateISO);

      const mealSnapshots = {};
      const MEAL_LABELS_AR = { breakfast:"الإفطار", lunch:"الغداء", dinner:"العشاء", snacks:"خفيفة" };
      MEALS.forEach(meal => {
        const entries = FoodLog.entries[meal];
        const mealCal = Math.round(
          entries.reduce((s, { food, grams }) =>
            s + (food.cal || 0) * grams / 100, 0)
        );
        mealSnapshots[meal] = {
          cal:   mealCal,
          label: MEAL_LABELS_AR[meal],
          items: entries.map(({ food, grams }) => ({
            nameAr: food.nameAr || food.name,
            nameEn: food.nameEn || "",
            grams,
            cal:    Math.round((food.cal || 0) * grams / 100),
          })),
        };
      });

      const dayObj = {
        date:    dateISO,
        dateStr: new Date().toLocaleDateString("ar-EG", {
          weekday: "long", year: "numeric", month: "long", day: "numeric"
        }),
        savedAt: new Date().toISOString(),
        totals:  {
          calories: t.calories,
          protein:  Math.round(t.protein * 10) / 10,
          fat:      Math.round(t.fat     * 10) / 10,
          carbs:    Math.round(t.carbs   * 10) / 10,
          veg:      Math.round(t.veg     * 10) / 10,
        },
        water: {
          ml:      WaterState.totalML(),
          bottles: WaterState.get(),
        },
        meals: mealSnapshots,
      };

      /* Prepend (newest first) and trim to MAX_DAYS */
      _days.unshift(dayObj);
      if (_days.length > MAX_DAYS) _days = _days.slice(0, MAX_DAYS);
      _persist();
    },

    remove(dateISO) {
      _days = _days.filter(d => d.date !== dateISO);
      _persist();
    },

    count() { return _days.length; },
  };
})();

/* ──────────────────────────────────────────────
   HISTORY MODAL UI
   ────────────────────────────────────────────── */

function openHistoryModal() {
  _renderHistoryModal();
  document.getElementById("historyModal").classList.add("open");
}

function closeHistoryModal() {
  document.getElementById("historyModal").classList.remove("open");
}

function _historyUpdateFab() {
  const count = HistoryDB.count();
  const badge = document.getElementById("historyFabBadge");
  if (!badge) return;
  if (count > 0) {
    badge.textContent = count;
    badge.style.display = "inline-flex";
  } else {
    badge.style.display = "none";
  }
}

function _daysAgo(dateISO) {
  const today = new Date(); today.setHours(0,0,0,0);
  const d     = new Date(dateISO); d.setHours(0,0,0,0);
  const diff  = Math.round((today - d) / 86400000);
  if (diff === 1) return "أمس";
  if (diff === 0) return "اليوم";
  return `منذ ${diff} أيام`;
}

function _renderHistoryModal() {
  const days   = HistoryDB.getAll();
  const body   = document.getElementById("historyBody");
  const count  = document.getElementById("historyCount");
  if (count) count.textContent = `${days.length} يوم`;

  if (!days.length) {
    body.innerHTML = `
      <div class="history-empty">
        <div class="history-empty__icon">📋</div>
        <div>لا يوجد سجل أيام سابقة بعد</div>
        <div style="font-size:.72rem;margin-top:6px;color:var(--text-muted)">عند بدء يوم جديد سيُحفظ اليوم الحالي هنا تلقائياً</div>
      </div>`;
    return;
  }

  const MEAL_EMOJI = { breakfast:"🌅", lunch:"☀️", dinner:"🌙", snacks:"🍎" };

  body.innerHTML = days.map((day, idx) => {
    const pct = Math.min(100, Math.round((day.totals.calories / TARGET_KCAL) * 100));
    const over = day.totals.calories > TARGET_KCAL;

    /* Macro bars */
    const macroBars = [
      { label:"بروتين", val: day.totals.protein, target: MACRO_TARGETS.protein, color: "var(--protein)" },
      { label:"دهون",   val: day.totals.fat,     target: MACRO_TARGETS.fat,     color: "var(--fat)" },
      { label:"كارب",   val: day.totals.carbs,   target: MACRO_TARGETS.carbs,   color: "var(--carbs)" },
    ].map(m => {
      const p = Math.min(100, Math.round((m.val / m.target) * 100));
      return `<div class="history-mbar">
        <span class="history-mbar__label">${m.label}</span>
        <div class="history-mbar__track"><div class="history-mbar__fill" style="width:${p}%;background:${m.color}"></div></div>
        <span class="history-mbar__val">${m.val}g</span>
      </div>`;
    }).join("");

    /* Meal cells */
    const mealCells = MEALS.map(meal => {
      const ms = day.meals[meal];
      if (!ms || !ms.items.length) return "";
      const preview = ms.items.slice(0,3).map(i => i.nameAr).join(" · ");
      const more    = ms.items.length > 3 ? ` +${ms.items.length - 3}` : "";
      return `<div class="history-meal-cell">
        <span class="history-meal-cell__emoji">${MEAL_EMOJI[meal]}</span>
        <div class="history-meal-cell__info">
          <div class="history-meal-cell__name">${ms.label}</div>
          <div class="history-meal-cell__items">${preview}${more}</div>
        </div>
        <span class="history-meal-cell__cal">${ms.cal}</span>
      </div>`;
    }).filter(Boolean).join("");

    const waterRow = day.water && day.water.ml > 0
      ? `<div class="history-water-row">
          <span>💧 الماء:</span>
          <span class="history-water-row__val">${day.water.ml} مل</span>
          <span>(${day.water.bottles} ${day.water.bottles === 1 ? "زجاجة" : "زجاجات"})</span>
         </div>`
      : "";

    return `
      <div class="history-day" id="hday-${idx}">
        <div class="history-day__header" onclick="_toggleHistoryDay(${idx})">
          <div class="history-day__date-group">
            <span class="history-day__dot" style="${over ? 'background:#D07070;box-shadow:0 0 6px rgba(208,112,112,.4)' : ''}"></span>
            <div>
              <div class="history-day__date">${day.dateStr}</div>
            </div>
            <span class="history-day__ago">${_daysAgo(day.date)}</span>
          </div>
          <div class="history-day__summary">
            <div class="history-day__macros">
              <span class="history-macro-pill history-macro-pill--pro">${day.totals.protein}g</span>
              <span class="history-macro-pill history-macro-pill--carb">${day.totals.carbs}g</span>
              <span class="history-macro-pill history-macro-pill--wat">${day.water?.ml || 0}ml</span>
            </div>
            <span class="history-day__cal">${day.totals.calories}</span>
            <svg class="history-day__chevron" viewBox="0 0 24 24"><polyline points="6 9 12 15 18 9"/></svg>
          </div>
        </div>

        <div class="history-day__body">

          <!-- Cal bar -->
          <div class="history-cal-bar-wrap">
            <div class="history-cal-bar-label">
              <span>السعرات الحرارية</span>
              <span>${day.totals.calories} / ${TARGET_KCAL} kcal (${pct}%)</span>
            </div>
            <div class="history-cal-bar-track">
              <div class="history-cal-bar-fill ${over ? 'over' : ''}" style="width:${pct}%"></div>
            </div>
          </div>

          <!-- Macro bars -->
          <div class="history-macro-bars">${macroBars}</div>

          <!-- Meal cells -->
          ${mealCells ? `<div class="history-meals-grid">${mealCells}</div>` : ""}

          <!-- Water -->
          ${waterRow}

          <!-- Delete -->
          <div style="display:flex;justify-content:flex-end">
            <button class="history-day__del" onclick="_deleteHistoryDay('${day.date}')">🗑 حذف هذا اليوم</button>
          </div>

        </div>
      </div>`;
  }).join("");
}

function _toggleHistoryDay(idx) {
  const el = document.getElementById(`hday-${idx}`);
  if (el) el.classList.toggle("expanded");
}

function _deleteHistoryDay(dateISO) {
  if (!confirm("هل تريد حذف سجل هذا اليوم نهائياً؟")) return;
  HistoryDB.remove(dateISO);
  _renderHistoryModal();
  _historyUpdateFab();
  showToast("🗑 تم حذف سجل اليوم");
}

/* Init history fab badge on load */
document.addEventListener("DOMContentLoaded", () => {
  _historyUpdateFab();

  /* Close history modal on overlay click */
  const histModal = document.getElementById("historyModal");
  if (histModal) {
    histModal.addEventListener("click", e => {
      if (e.target === histModal) closeHistoryModal();
    });
  }
});

/* ──────────────────────────────────────────────
   Restore banner
   ────────────────────────────────────────────── */
function showRestoreBanner(savedAt) {
  const slot = document.getElementById("restoreBannerSlot");
  if (!slot) return;
  let timeLabel = "";
  try {
    const d = new Date(savedAt);
    timeLabel = d.toLocaleTimeString("ar-EG", { hour: "2-digit", minute: "2-digit" });
  } catch(_) {}
  slot.innerHTML = `
    <div class="restore-banner" onclick="dismissRestoreBanner()" title="اضغط للإخفاء">
      <span class="restore-banner__icon">✅</span>
      <span class="restore-banner__text">تم استعادة بياناتك المحفوظة${timeLabel ? ` (${timeLabel})` : ""}</span>
      <button class="restore-banner__close" onclick="dismissRestoreBanner()" aria-label="إغلاق">✕</button>
    </div>`;
  /* Auto-dismiss after 5 s */
  setTimeout(dismissRestoreBanner, 5000);
}

function dismissRestoreBanner() {
  const slot = document.getElementById("restoreBannerSlot");
  if (slot) slot.innerHTML = "";
}

/* ══════════════════════════════════════════════════════════════
   FOOD REFERENCE DATABASE SYSTEM
   ══════════════════════════════════════════════════════════════

   FUNCTIONS:
     calculateFoodByGrams(food, grams)  → { calories, protein, fat, carbs }
     calculateMealTotals(mealItems)     → { calories, protein, fat, carbs }
     saveFoodDatabase()                 → saves to localStorage "foodDatabase"
     loadFoodDatabase()                 → loads from localStorage "foodDatabase"
     addFoodToDatabase()                → reads form + validates + saves
     addItemToMeal(foodId, grams)       → adds calculated item to _fdbMealItems[]

   DATA STRUCTURE — food entry (user-defined):
     { id, name, nameEn, nameAr, emoji,
       cal, calories_per_100g,
       protein, protein_per_100g,
       fat, fat_per_100g,
       carbs, carbs_per_100g,
       isVeg, isUserDefined }

   DATA STRUCTURE — meal item:
     { foodId, grams, calculated: { calories, protein, fat, carbs } }
   ══════════════════════════════════════════════════════════════ */

/* ─── 1. CORE CALCULATION FUNCTIONS ──────────────────────────── */

/**
 * calculateFoodByGrams(food, grams)
 * Pure function — scales per-100g values to actual grams consumed.
 * formula: value = (grams / 100) * value_per_100g
 */
function calculateFoodByGrams(food, grams) {
  if (!food || !grams || grams <= 0) {
    return { calories: 0, protein: 0, fat: 0, carbs: 0 };
  }
  const ratio = grams / 100;
  return {
    calories: Math.round((food.calories_per_100g || food.cal     || 0) * ratio * 10) / 10,
    protein:  Math.round((food.protein_per_100g  || food.protein || 0) * ratio * 10) / 10,
    fat:      Math.round((food.fat_per_100g      || food.fat     || 0) * ratio * 10) / 10,
    carbs:    Math.round((food.carbs_per_100g    || food.carbs   || 0) * ratio * 10) / 10,
  };
}

/**
 * calculateMealTotals(mealItems)
 * Sums calculated nutrition across all meal items.
 */
function calculateMealTotals(mealItems) {
  if (!Array.isArray(mealItems) || !mealItems.length) {
    return { calories: 0, protein: 0, fat: 0, carbs: 0 };
  }
  return mealItems.reduce((totals, item) => {
    const c = item.calculated || {};
    return {
      calories: Math.round((totals.calories + (c.calories || 0)) * 10) / 10,
      protein:  Math.round((totals.protein  + (c.protein  || 0)) * 10) / 10,
      fat:      Math.round((totals.fat      + (c.fat      || 0)) * 10) / 10,
      carbs:    Math.round((totals.carbs    + (c.carbs    || 0)) * 10) / 10,
    };
  }, { calories: 0, protein: 0, fat: 0, carbs: 0 });
}

/* ─── 2. PERSISTENCE ─────────────────────────────────────────── */

const FDB_STORAGE_KEY = "foodDatabase";

/**
 * saveFoodDatabase()
 * Saves user-defined foods to localStorage under "foodDatabase".
 */
function saveFoodDatabase() {
  try {
    localStorage.setItem(FDB_STORAGE_KEY, JSON.stringify(_fdbUserFoods));
    return true;
  } catch (e) {
    console.warn("FoodDatabase: save failed", e);
    return false;
  }
}

/**
 * loadFoodDatabase()
 * Restores user-defined foods from localStorage.
 */
function loadFoodDatabase() {
  try {
    const raw = localStorage.getItem(FDB_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch (e) {
    console.warn("FoodDatabase: load failed", e);
    return [];
  }
}

/* In-memory user foods — hydrated immediately */
let _fdbUserFoods = loadFoodDatabase();

/** Look up food by id in both built-in DB and user-defined foods */
function getFdbFoodById(id) {
  return _fdbUserFoods.find(f => f.id === id)
      || foodDB.find(f => f.id === id)
      || null;
}

/** Merged list: built-in + user-defined */
function getAllFdbFoods() {
  return [...foodDB, ..._fdbUserFoods.filter(u => !foodDB.find(b => b.id === u.id))];
}

/* ─── 3. addFoodToDatabase() ──────────────────────────────────── */

/**
 * addFoodToDatabase()
 * Reads FDB form → validates → creates/updates entry → saves to localStorage.
 */
function addFoodToDatabase() {
  const nameAr = document.getElementById("fdbName").value.trim();
  const nameEn = document.getElementById("fdbNameEn").value.trim() || nameAr;
  const emoji  = document.getElementById("fdbEmoji").value.trim()  || "🍽";
  const cal    = parseFloat(document.getElementById("fdbCal").value)  || 0;
  const pro    = parseFloat(document.getElementById("fdbPro").value)  || 0;
  const fat    = parseFloat(document.getElementById("fdbFat").value)  || 0;
  const carb   = parseFloat(document.getElementById("fdbCarb").value) || 0;
  const isVeg  = document.getElementById("fdbIsVeg").checked;
  const editId = document.getElementById("fdbEditId").value;

  if (!nameAr) { showToast("⚠️ أدخل اسم الطعام"); return; }
  if (cal <= 0 && (pro + fat + carb) <= 0) {
    showToast("⚠️ أدخل قيمة غذائية واحدة على الأقل"); return;
  }

  /* Auto-calculate calories if missing */
  const finalCal = cal || Math.round(pro * 4 + fat * 9 + carb * 4);

  const foodEntry = {
    id:                editId || `user_${Date.now()}`,
    name:              nameAr,
    nameEn,
    nameAr,
    emoji,
    /* Keep both naming conventions for full compat */
    cal:               finalCal,
    calories_per_100g: finalCal,
    protein:           Math.round(pro  * 10) / 10,
    protein_per_100g:  Math.round(pro  * 10) / 10,
    fat:               Math.round(fat  * 10) / 10,
    fat_per_100g:      Math.round(fat  * 10) / 10,
    carbs:             Math.round(carb * 10) / 10,
    carbs_per_100g:    Math.round(carb * 10) / 10,
    isVeg,
    isUserDefined: true,
  };

  if (editId) {
    /* Edit existing */
    const uIdx = _fdbUserFoods.findIndex(f => f.id === editId);
    if (uIdx >= 0) _fdbUserFoods[uIdx] = foodEntry;
    /* Sync live foodDB */
    const dbIdx = foodDB.findIndex(f => f.id === editId);
    if (dbIdx >= 0) foodDB[dbIdx] = foodEntry;
    showToast(`✓ تم تعديل "${nameAr}"`);
  } else {
    /* New food — add to user list AND live foodDB */
    _fdbUserFoods.push(foodEntry);
    foodDB.push(foodEntry);
    showToast(`✓ تمت إضافة "${nameAr}" إلى قاعدة البيانات`);
  }

  saveFoodDatabase();
  fdbClearForm();
  fdbRefreshList();
  fdbRefreshBuilderSelect();
  _fdbRefreshFoodModal();
}

/* ─── 4. DELETE / EDIT ────────────────────────────────────────── */

function deleteFoodFromDatabase(id) {
  const food = _fdbUserFoods.find(f => f.id === id);
  if (!food) return;
  _fdbUserFoods = _fdbUserFoods.filter(f => f.id !== id);
  const dbIdx = foodDB.findIndex(f => f.id === id);
  if (dbIdx >= 0) foodDB.splice(dbIdx, 1);
  saveFoodDatabase();
  fdbRefreshList();
  fdbRefreshBuilderSelect();
  _fdbRefreshFoodModal();
  showToast(`🗑 تم حذف "${food.nameAr || food.name}"`);
}

function editFoodInDatabase(id) {
  const food = getFdbFoodById(id);
  if (!food || !food.isUserDefined) return;
  document.getElementById("fdbName").value   = food.nameAr || food.name || "";
  document.getElementById("fdbNameEn").value = food.nameEn || "";
  document.getElementById("fdbEmoji").value  = food.emoji  || "🍽";
  document.getElementById("fdbCal").value    = food.calories_per_100g || food.cal     || "";
  document.getElementById("fdbPro").value    = food.protein_per_100g  || food.protein || "";
  document.getElementById("fdbFat").value    = food.fat_per_100g      || food.fat     || "";
  document.getElementById("fdbCarb").value   = food.carbs_per_100g    || food.carbs   || "";
  document.getElementById("fdbIsVeg").checked = !!food.isVeg;
  document.getElementById("fdbEditId").value  = id;
  document.getElementById("fdbSaveBtnLabel").textContent = "حفظ التعديلات";
  document.getElementById("fdbCancelEdit").style.display = "";
  fdbLivePreview();
  switchFdbTab("add");
}

function fdbCancelEdit() {
  fdbClearForm();
}

/* ─── 5. FORM HELPERS ─────────────────────────────────────────── */

function fdbClearForm() {
  ["fdbName","fdbNameEn","fdbEmoji","fdbCal","fdbPro","fdbFat","fdbCarb"].forEach(id => {
    document.getElementById(id).value = "";
  });
  document.getElementById("fdbIsVeg").checked = false;
  document.getElementById("fdbEditId").value  = "";
  document.getElementById("fdbCancelEdit").style.display = "none";
  document.getElementById("fdbSaveBtnLabel").textContent = "حفظ الطعام في قاعدة البيانات";
  document.getElementById("fdbPreview").classList.remove("visible");
}

function fdbAutoCal() {
  const calEl = document.getElementById("fdbCal");
  if (calEl.value !== "" && parseFloat(calEl.value) > 0) return;
  const pro  = parseFloat(document.getElementById("fdbPro").value)  || 0;
  const fat  = parseFloat(document.getElementById("fdbFat").value)  || 0;
  const carb = parseFloat(document.getElementById("fdbCarb").value) || 0;
  const calc = Math.round(pro * 4 + fat * 9 + carb * 4);
  if (calc > 0) calEl.value = calc;
}

function fdbLivePreview() {
  const name = document.getElementById("fdbName").value.trim();
  const cal  = parseFloat(document.getElementById("fdbCal").value)  || 0;
  const pro  = parseFloat(document.getElementById("fdbPro").value)  || 0;
  const fat  = parseFloat(document.getElementById("fdbFat").value)  || 0;
  const carb = parseFloat(document.getElementById("fdbCarb").value) || 0;
  const preview = document.getElementById("fdbPreview");
  if (!name && !cal && !pro && !fat && !carb) {
    preview.classList.remove("visible"); return;
  }
  preview.classList.add("visible");
  document.getElementById("prevCal").textContent  = cal  || Math.round(pro*4+fat*9+carb*4);
  document.getElementById("prevPro").textContent  = pro  + "g";
  document.getElementById("prevFat").textContent  = fat  + "g";
  document.getElementById("prevCarb").textContent = carb + "g";
}

/* ─── 6. DB LIST RENDERING ────────────────────────────────────── */

let _fdbSearchQuery = "";

function fdbFilterList(q) {
  _fdbSearchQuery = (q || "").trim().toLowerCase();
  fdbRefreshList();
}

function fdbRefreshList() {
  const list  = document.getElementById("fdbList");
  const count = document.getElementById("fdbCount");
  if (!list) return;
  const all = getAllFdbFoods();
  if (count) count.textContent = `${all.length} طعام`;
  const q = _fdbSearchQuery;
  const filtered = q
    ? all.filter(f =>
        (f.nameAr || f.name || "").toLowerCase().includes(q) ||
        (f.nameEn || "").toLowerCase().includes(q)
      )
    : all;

  if (!filtered.length) {
    list.innerHTML = `<div class="fdb-empty">لا توجد نتائج${q ? ` لـ "${q}"` : ""}</div>`;
    return;
  }

  list.innerHTML = filtered.map(f => {
    const cal  = f.calories_per_100g || f.cal     || 0;
    const pro  = f.protein_per_100g  || f.protein || 0;
    const fat  = f.fat_per_100g      || f.fat     || 0;
    const carb = f.carbs_per_100g    || f.carbs   || 0;
    const isUser = !!f.isUserDefined;
    return `
      <div class="fdb-item ${isUser ? "fdb-item--user" : ""}">
        <div class="fdb-item__emoji">${f.emoji || "🍽"}</div>
        <div class="fdb-item__info">
          <div class="fdb-item__name">${f.nameAr || f.name}${f.nameEn && f.nameEn !== (f.nameAr || f.name) ? ` · <span style="font-weight:400;color:var(--text-muted)">${f.nameEn}</span>` : ""}</div>
          <div class="fdb-item__macros">🔥 ${cal} kcal · 🥩 ${pro}g · 🫒 ${fat}g · 🌾 ${carb}g — لكل 100g</div>
        </div>
        ${isUser ? `<span class="fdb-item__badge">مخصص</span>` : ""}
        <div class="fdb-item__actions">
          ${isUser ? `
            <button class="fdb-btn fdb-btn--edit" onclick="editFoodInDatabase('${f.id}')" title="تعديل">✏️</button>
            <button class="fdb-btn fdb-btn--del"  onclick="deleteFoodFromDatabase('${f.id}')" title="حذف">🗑</button>
          ` : ""}
        </div>
      </div>`;
  }).join("");
}

/* ─── 7. MODAL OPEN / CLOSE / TABS ───────────────────────────── */

function openFdbModal() {
  fdbClearForm();
  _fdbSearchQuery = "";
  const si = document.getElementById("fdbSearchInput");
  if (si) si.value = "";
  fdbRefreshList();
  document.getElementById("fdbModal").classList.add("open");
}

function closeFdbModal() {
  document.getElementById("fdbModal").classList.remove("open");
}

function switchFdbTab(tab) {
  document.getElementById("fdbTabAdd").classList.toggle("active",    tab === "add");
  document.getElementById("fdbTabBrowse").classList.toggle("active", tab === "browse");
  document.getElementById("fdbPanelAdd").classList.toggle("active",    tab === "add");
  document.getElementById("fdbPanelBrowse").classList.toggle("active", tab === "browse");
  if (tab === "browse") fdbRefreshList();
}

/* ─── 8. MEAL CALCULATOR ─────────────────────────────────────── */

let _fdbMealItems = [];  // [{ foodId, grams, calculated }]

/**
 * addItemToMeal(foodId, grams)
 * Core function: looks up food, runs calculateFoodByGrams, pushes to list.
 */
function addItemToMeal(foodId, grams) {
  const food = getFdbFoodById(foodId);
  if (!food) { showToast("⚠️ الطعام غير موجود"); return; }
  if (!grams || grams <= 0) { showToast("⚠️ أدخل كمية صحيحة"); return; }

  const calculated = calculateFoodByGrams(food, grams);

  /* Merge duplicates — combine grams */
  const existing = _fdbMealItems.find(i => i.foodId === foodId);
  if (existing) {
    existing.grams += grams;
    existing.calculated = calculateFoodByGrams(food, existing.grams);
  } else {
    _fdbMealItems.push({ foodId, grams, calculated });
  }

  _fdbRenderMealItems();
  _fdbUpdateTotals();
}

/** UI wrapper — reads the inline form */
function fdbMealAddItem() {
  const sel   = document.getElementById("fdbMealFoodSelect");
  const grams = parseFloat(document.getElementById("fdbMealGrams").value) || 0;
  if (!sel.value) { showToast("⚠️ اختر طعاماً أولاً"); return; }
  if (grams < 1)  { showToast("⚠️ أدخل كمية أكبر من صفر"); return; }
  addItemToMeal(sel.value, grams);
  sel.value = "";
  document.getElementById("fdbMealGrams").value = "100";
}

function fdbMealRemoveItem(foodId) {
  _fdbMealItems = _fdbMealItems.filter(i => i.foodId !== foodId);
  _fdbRenderMealItems();
  _fdbUpdateTotals();
}

function fdbMealReset() {
  _fdbMealItems = [];
  _fdbRenderMealItems();
  _fdbUpdateTotals();
}

function _fdbRenderMealItems() {
  const container = document.getElementById("fdbMealItemsList");
  const btn       = document.getElementById("fdbAddMealBtn");
  if (!container) return;

  if (!_fdbMealItems.length) {
    container.innerHTML = `<div class="fdb-empty">أضف أطعمة من القائمة أعلاه لبناء الوجبة وحساب إجمالياتها</div>`;
    if (btn) btn.disabled = true;
    return;
  }
  if (btn) btn.disabled = false;

  container.innerHTML = _fdbMealItems.map(({ foodId, grams, calculated: c }) => {
    const food = getFdbFoodById(foodId);
    if (!food) return "";
    return `
      <div class="fdb-meal-item">
        <div class="fdb-meal-item__emoji">${food.emoji || "🍽"}</div>
        <div class="fdb-meal-item__info">
          <div class="fdb-meal-item__name">${food.nameAr || food.name}
            <span style="font-weight:400;color:var(--text-muted)">(${grams}g)</span>
          </div>
          <div class="fdb-meal-item__calc">
            🔥 ${c.calories} kcal &nbsp;·&nbsp; 🥩 ${c.protein}g &nbsp;·&nbsp; 🫒 ${c.fat}g &nbsp;·&nbsp; 🌾 ${c.carbs}g
          </div>
        </div>
        <button class="fdb-meal-item__remove" onclick="fdbMealRemoveItem('${foodId}')" title="حذف">✕</button>
      </div>`;
  }).join("");
}

function _fdbUpdateTotals() {
  const totals   = calculateMealTotals(_fdbMealItems);
  const row      = document.getElementById("fdbTotalsRow");
  const hasItems = _fdbMealItems.length > 0;
  if (row) row.style.display = hasItems ? "grid" : "none";
  if (!hasItems) return;
  document.getElementById("fdbTotalCal").textContent  = totals.calories;
  document.getElementById("fdbTotalPro").textContent  = totals.protein + "g";
  document.getElementById("fdbTotalFat").textContent  = totals.fat     + "g";
  document.getElementById("fdbTotalCarb").textContent = totals.carbs   + "g";
}

/** Commit all meal calculator items to the main FoodLog tracker */
function fdbMealCommit() {
  if (!_fdbMealItems.length) return;
  const target = document.getElementById("fdbBuilderTargetMeal").value;
  _fdbMealItems.forEach(({ foodId, grams }) => {
    const food = getFdbFoodById(foodId);
    if (food) FoodLog.add(target, food, grams);
  });
  const totals = calculateMealTotals(_fdbMealItems);
  showToast(`✓ أضيفت الوجبة (${totals.calories} kcal) إلى ${MEAL_LABELS[target] || target}`);
  fdbMealReset();
}

/* ─── 9. SYNC HELPERS ────────────────────────────────────────── */

function fdbRefreshBuilderSelect() {
  const sel = document.getElementById("fdbMealFoodSelect");
  if (!sel) return;
  const cur = sel.value;
  sel.innerHTML = `<option value="">— اختر طعاماً من قاعدة البيانات —</option>`;
  getAllFdbFoods().forEach(f => {
    const opt = document.createElement("option");
    opt.value = f.id;
    const cal = f.calories_per_100g || f.cal || 0;
    opt.textContent = `${f.emoji || ""} ${f.nameAr || f.name} (${cal} kcal/100g)`;
    sel.appendChild(opt);
  });
  if (cur) sel.value = cur;
}

function _fdbRefreshFoodModal() {
  if (document.getElementById("foodModal").classList.contains("open")) {
    filterFoods(document.getElementById("foodSearchInput").value || "");
  }
}

/* ─── 10. INIT HOOK ──────────────────────────────────────────── */
document.addEventListener("DOMContentLoaded", () => {
  /* Merge user foods into live foodDB for existing modal compat */
  _fdbUserFoods.forEach(f => {
    if (!foodDB.find(x => x.id === f.id)) foodDB.push(f);
  });

  /* Close FDB modal on overlay click */
  const fdbModal = document.getElementById("fdbModal");
  if (fdbModal) {
    fdbModal.addEventListener("click", e => {
      if (e.target === fdbModal) closeFdbModal();
    });
  }

  /* Populate meal calculator select */
  fdbRefreshBuilderSelect();
  _fdbRenderMealItems();

  /* Init water tracker */
  waterRenderBottles();
});

/* ══════════════════════════════════════════════════════════════
   WATER TRACKER
   ══════════════════════════════════════════════════════════════
   State: number of filled 600ml bottles
   Target: 4 bottles = 2400ml (WHO daily recommendation)
   Persisted in localStorage under "waterTracker_v1"
   ══════════════════════════════════════════════════════════════ */

const WATER_BOTTLE_ML = 600;
const WATER_TARGET_ML = 2400; // 4 bottles

const WaterState = (() => {
  const KEY = "waterTracker_v1";

  function todayISO() {
    const d = new Date();
    return `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,"0")}-${String(d.getDate()).padStart(2,"0")}`;
  }

  let _bottles = 0;

  function _load() {
    try {
      const raw = localStorage.getItem(KEY);
      if (!raw) return;
      const p = JSON.parse(raw);
      /* Reset if it's a new day */
      if (p.date !== todayISO()) { _bottles = 0; _save(); return; }
      _bottles = p.bottles || 0;
    } catch(e) { _bottles = 0; }
  }

  function _save() {
    try {
      localStorage.setItem(KEY, JSON.stringify({ date: todayISO(), bottles: _bottles }));
    } catch(e) {}
  }

  _load();

  return {
    get()       { return _bottles; },
    add()       { _bottles++; _save(); },
    remove()    { if (_bottles > 0) { _bottles--; _save(); } },
    reset()     { _bottles = 0; _save(); },
    totalML()   { return _bottles * WATER_BOTTLE_ML; },
  };
})();

function waterAddBottle() {
  WaterState.add();
  waterRenderBottles();
  showToast(`💧 ${WaterState.totalML()} مل — أحسنت!`);
}

function waterRemoveBottle() {
  WaterState.remove();
  waterRenderBottles();
}

function waterReset() {
  WaterState.reset();
  waterRenderBottles();
  showToast("تم مسح سجل الماء");
}

function waterRenderBottles() {
  const container = document.getElementById("waterBottles");
  if (!container) return;

  const filled    = WaterState.get();
  const totalML   = WaterState.totalML();
  const pct       = Math.min(100, Math.round((totalML / WATER_TARGET_ML) * 100));

  /* Update badge */
  const badge = document.getElementById("waterBadge");
  if (badge) badge.textContent = `${totalML} مل`;

  /* Update progress */
  const fill  = document.getElementById("waterProgressFill");
  const label = document.getElementById("waterProgressLabel");
  if (fill)  fill.style.width = `${pct}%`;
  if (label) label.textContent = `${totalML} / ${WATER_TARGET_ML} مل`;

  /* Render bottles */
  let html = "";
  for (let i = 0; i < Math.max(filled, 4); i++) {
    const isFilled = i < filled;
    html += `
      <div class="water-bottle-wrap" onclick="waterToggleBottle(${i})" title="${isFilled ? 'إزالة هذه الزجاجة' : 'تعليم كمكتملة'}">
        <div class="water-bottle ${isFilled ? 'filled' : ''}">
          <div class="water-bottle__cap"></div>
          <div class="water-bottle__fill"></div>
        </div>
        <span class="water-bottle__label">${i + 1}</span>
      </div>`;
  }

  /* Add bottle button */
  html += `
    <div class="water-add-wrap">
      <button class="water-add-btn" onclick="event.stopPropagation(); waterAddBottle()" title="إضافة زجاجة">＋</button>
      <span style="font-size:.58rem;color:var(--text-muted);font-weight:600;">600ml</span>
    </div>`;

  container.innerHTML = html;
}

function waterToggleBottle(index) {
  const filled = WaterState.get();
  /* If clicking the last filled bottle → remove, else add up to that index */
  if (index === filled - 1) {
    waterRemoveBottle();
  } else if (index >= filled) {
    /* Fill up to this bottle */
    const toAdd = index - filled + 1;
    for (let i = 0; i < toAdd; i++) WaterState.add();
    waterRenderBottles();
    showToast(`💧 ${WaterState.totalML()} مل — أحسنت!`);
  }
}

/* ══════════════════════════════════════════════════════════════
   EXCEL EXPORT
   ══════════════════════════════════════════════════════════════
   Exports:
     Sheet 1 — "سجل اليوم": each food entry with timestamp + meal
     Sheet 2 — "القيم الغذائية":  daily nutrition summary
   Uses pure JS to generate a proper .xlsx via the SheetJS-compatible
   CSV approach (no library needed — outputs .xls HTML table format
   that Excel opens natively).
   ══════════════════════════════════════════════════════════════ */

function exportToExcel() {
  const today = new Date();
  const dateStr = today.toLocaleDateString("ar-EG", {
    weekday: "long", year: "numeric", month: "long", day: "numeric"
  });
  const dateISO = `${today.getFullYear()}-${String(today.getMonth()+1).padStart(2,"0")}-${String(today.getDate()).padStart(2,"0")}`;

  const MEAL_NAME = { breakfast:"الإفطار", lunch:"الغداء", dinner:"العشاء", snacks:"خفيفة" };

  /* ── Collect all log entries with timestamps ── */
  const logRows = [];
  MEALS.forEach(meal => {
    FoodLog.entries[meal].forEach(({ food, grams, id }) => {
      /* id is a timestamp (Date.now()) — use it as time reference */
      const t = new Date(id);
      const timeStr = t.toLocaleTimeString("ar-EG", { hour: "2-digit", minute: "2-digit" });
      const ratio   = grams / 100;
      logRows.push({
        time:    timeStr,
        meal:    MEAL_NAME[meal] || meal,
        nameAr:  food.nameAr || food.nameEn,
        nameEn:  food.nameEn || "",
        grams,
        cal:     Math.round(food.cal * ratio),
        protein: +(food.protein * ratio).toFixed(1),
        fat:     +(food.fat     * ratio).toFixed(1),
        carbs:   +(food.carbs   * ratio).toFixed(1),
      });
    });
  });

  /* Sort by time */
  logRows.sort((a, b) => a.time.localeCompare(b.time));

  /* ── Build HTML workbook (Excel-compatible multi-sheet) ── */
  const t = State.totals;
  const waterML  = WaterState.totalML();
  const calPct   = Math.min(100, Math.round((t.calories / TARGET_KCAL) * 100));

  const sheetLog = `
    <table>
      <tr>
        <th colspan="9" style="background:#1A6B3A;color:#fff;font-size:14pt;text-align:center;padding:8px">
          سجل وجبات يوم ${dateStr}
        </th>
      </tr>
      <tr style="background:#E8F5E9">
        <th style="padding:6px 10px;border:1px solid #ccc">الوقت</th>
        <th style="padding:6px 10px;border:1px solid #ccc">الوجبة</th>
        <th style="padding:6px 10px;border:1px solid #ccc">الطعام (عربي)</th>
        <th style="padding:6px 10px;border:1px solid #ccc">الطعام (إنجليزي)</th>
        <th style="padding:6px 10px;border:1px solid #ccc">الكمية (g)</th>
        <th style="padding:6px 10px;border:1px solid #ccc">سعرات (kcal)</th>
        <th style="padding:6px 10px;border:1px solid #ccc">بروتين (g)</th>
        <th style="padding:6px 10px;border:1px solid #ccc">دهون (g)</th>
        <th style="padding:6px 10px;border:1px solid #ccc">كارب (g)</th>
      </tr>
      ${logRows.length ? logRows.map(r => `
        <tr>
          <td style="padding:5px 10px;border:1px solid #ddd;text-align:center">${r.time}</td>
          <td style="padding:5px 10px;border:1px solid #ddd;text-align:center">${r.meal}</td>
          <td style="padding:5px 10px;border:1px solid #ddd">${r.nameAr}</td>
          <td style="padding:5px 10px;border:1px solid #ddd">${r.nameEn}</td>
          <td style="padding:5px 10px;border:1px solid #ddd;text-align:center">${r.grams}</td>
          <td style="padding:5px 10px;border:1px solid #ddd;text-align:center;color:#C8773A;font-weight:600">${r.cal}</td>
          <td style="padding:5px 10px;border:1px solid #ddd;text-align:center;color:#C8773A">${r.protein}</td>
          <td style="padding:5px 10px;border:1px solid #ddd;text-align:center;color:#D4944A">${r.fat}</td>
          <td style="padding:5px 10px;border:1px solid #ddd;text-align:center;color:#357252">${r.carbs}</td>
        </tr>`).join("") : `
        <tr>
          <td colspan="9" style="padding:12px;text-align:center;color:#999;border:1px solid #ddd">
            لا توجد وجبات مسجلة لهذا اليوم
          </td>
        </tr>`}
      <!-- Totals row -->
      ${logRows.length ? `
      <tr style="background:#FFF3E4;font-weight:700">
        <td colspan="5" style="padding:6px 10px;border:1px solid #ccc;text-align:left">الإجمالي اليومي</td>
        <td style="padding:6px 10px;border:1px solid #ccc;text-align:center;color:#C8773A">${t.calories}</td>
        <td style="padding:6px 10px;border:1px solid #ccc;text-align:center;color:#C8773A">${t.protein}</td>
        <td style="padding:6px 10px;border:1px solid #ccc;text-align:center;color:#D4944A">${t.fat}</td>
        <td style="padding:6px 10px;border:1px solid #ccc;text-align:center;color:#357252">${t.carbs}</td>
      </tr>` : ""}
    </table>`;

  const sheetNutrition = `
    <table>
      <tr>
        <th colspan="4" style="background:#1A3A6B;color:#fff;font-size:14pt;text-align:center;padding:8px">
          القيم الغذائية اليومية — ${dateStr}
        </th>
      </tr>

      <tr style="background:#E8EAF6">
        <th style="padding:6px 10px;border:1px solid #ccc" colspan="4">🔥 السعرات الحرارية</th>
      </tr>
      <tr>
        <td style="padding:5px 10px;border:1px solid #ddd;background:#FFF3E4">الهدف اليومي</td>
        <td style="padding:5px 10px;border:1px solid #ddd;text-align:center;font-weight:700">${TARGET_KCAL} kcal</td>
        <td style="padding:5px 10px;border:1px solid #ddd;background:#FFF3E4">المُستهلك</td>
        <td style="padding:5px 10px;border:1px solid #ddd;text-align:center;font-weight:700;color:#C8773A">${t.calories} kcal</td>
      </tr>
      <tr>
        <td style="padding:5px 10px;border:1px solid #ddd;background:#FFF3E4">المتبقي</td>
        <td style="padding:5px 10px;border:1px solid #ddd;text-align:center;font-weight:700;color:${TARGET_KCAL - t.calories < 0 ? '#B84040' : '#357252'}">${TARGET_KCAL - t.calories} kcal</td>
        <td style="padding:5px 10px;border:1px solid #ddd;background:#FFF3E4">نسبة الاستهلاك</td>
        <td style="padding:5px 10px;border:1px solid #ddd;text-align:center;font-weight:700">${calPct}%</td>
      </tr>

      <tr><td colspan="4" style="padding:4px"></td></tr>

      <tr style="background:#E8EAF6">
        <th style="padding:6px 10px;border:1px solid #ccc">العنصر الغذائي</th>
        <th style="padding:6px 10px;border:1px solid #ccc">المُستهلك</th>
        <th style="padding:6px 10px;border:1px solid #ccc">الهدف</th>
        <th style="padding:6px 10px;border:1px solid #ccc">النسبة</th>
      </tr>
      <tr>
        <td style="padding:5px 10px;border:1px solid #ddd">🥩 بروتين</td>
        <td style="padding:5px 10px;border:1px solid #ddd;text-align:center;font-weight:600;color:#C8773A">${t.protein}g</td>
        <td style="padding:5px 10px;border:1px solid #ddd;text-align:center">${MACRO_TARGETS.protein}g</td>
        <td style="padding:5px 10px;border:1px solid #ddd;text-align:center">${Math.round((t.protein/MACRO_TARGETS.protein)*100)}%</td>
      </tr>
      <tr>
        <td style="padding:5px 10px;border:1px solid #ddd">🫒 دهون</td>
        <td style="padding:5px 10px;border:1px solid #ddd;text-align:center;font-weight:600;color:#D4944A">${t.fat}g</td>
        <td style="padding:5px 10px;border:1px solid #ddd;text-align:center">${MACRO_TARGETS.fat}g</td>
        <td style="padding:5px 10px;border:1px solid #ddd;text-align:center">${Math.round((t.fat/MACRO_TARGETS.fat)*100)}%</td>
      </tr>
      <tr>
        <td style="padding:5px 10px;border:1px solid #ddd">🌾 كربوهيدرات</td>
        <td style="padding:5px 10px;border:1px solid #ddd;text-align:center;font-weight:600;color:#357252">${t.carbs}g</td>
        <td style="padding:5px 10px;border:1px solid #ddd;text-align:center">${MACRO_TARGETS.carbs}g</td>
        <td style="padding:5px 10px;border:1px solid #ddd;text-align:center">${Math.round((t.carbs/MACRO_TARGETS.carbs)*100)}%</td>
      </tr>
      <tr>
        <td style="padding:5px 10px;border:1px solid #ddd">🥦 خضروات</td>
        <td style="padding:5px 10px;border:1px solid #ddd;text-align:center;font-weight:600;color:#4E8A35">${t.veg}g</td>
        <td style="padding:5px 10px;border:1px solid #ddd;text-align:center">${MACRO_TARGETS.veg}g</td>
        <td style="padding:5px 10px;border:1px solid #ddd;text-align:center">${Math.round((t.veg/MACRO_TARGETS.veg)*100)}%</td>
      </tr>

      <tr><td colspan="4" style="padding:4px"></td></tr>

      <tr style="background:#E3F2FD">
        <th style="padding:6px 10px;border:1px solid #ccc" colspan="4">💧 الماء</th>
      </tr>
      <tr>
        <td style="padding:5px 10px;border:1px solid #ddd">عدد الزجاجات (600ml)</td>
        <td style="padding:5px 10px;border:1px solid #ddd;text-align:center;font-weight:700;color:#3B82F6">${WaterState.get()}</td>
        <td style="padding:5px 10px;border:1px solid #ddd">إجمالي الماء</td>
        <td style="padding:5px 10px;border:1px solid #ddd;text-align:center;font-weight:700;color:#3B82F6">${waterML} مل</td>
      </tr>
      <tr>
        <td style="padding:5px 10px;border:1px solid #ddd">الهدف اليومي</td>
        <td style="padding:5px 10px;border:1px solid #ddd;text-align:center">${WATER_TARGET_ML} مل</td>
        <td style="padding:5px 10px;border:1px solid #ddd">نسبة الإنجاز</td>
        <td style="padding:5px 10px;border:1px solid #ddd;text-align:center;font-weight:700">${Math.min(100,Math.round((waterML/WATER_TARGET_ML)*100))}%</td>
      </tr>

      <tr><td colspan="4" style="padding:4px"></td></tr>

      <tr style="background:#F3E5F5">
        <th style="padding:6px 10px;border:1px solid #ccc" colspan="4">🍽 توزيع الوجبات</th>
      </tr>
      ${MEALS.map(meal => {
        const kcal = getMealCalories(meal);
        const entries = FoodLog.entries[meal].length;
        return `<tr>
          <td style="padding:5px 10px;border:1px solid #ddd">${MEAL_NAME[meal]}</td>
          <td style="padding:5px 10px;border:1px solid #ddd;text-align:center;font-weight:600;color:#C8773A">${kcal} kcal</td>
          <td style="padding:5px 10px;border:1px solid #ddd;text-align:center">عدد الأصناف</td>
          <td style="padding:5px 10px;border:1px solid #ddd;text-align:center">${entries}</td>
        </tr>`;
      }).join("")}

      <tr><td colspan="4" style="padding:4px"></td></tr>
      <tr style="background:#F5F5F5">
        <td colspan="4" style="padding:6px 10px;border:1px solid #ccc;font-size:9pt;color:#999;text-align:center">
          تم التصدير بواسطة Meal Planner · ${dateStr}
        </td>
      </tr>
    </table>`;

  /* ── Wrap in Excel-compatible HTML workbook ── */
  const workbook = `
    <html xmlns:o="urn:schemas-microsoft-com:office:office"
          xmlns:x="urn:schemas-microsoft-com:office:excel"
          xmlns="http://www.w3.org/TR/REC-html40">
    <head>
      <meta charset="UTF-8">
      <!--[if gte mso 9]>
      <xml>
        <x:ExcelWorkbook>
          <x:ExcelWorksheets>
            <x:ExcelWorksheet>
              <x:Name>سجل اليوم</x:Name>
              <x:WorksheetOptions><x:DisplayGridlines/></x:WorksheetOptions>
            </x:ExcelWorksheet>
            <x:ExcelWorksheet>
              <x:Name>القيم الغذائية</x:Name>
              <x:WorksheetOptions><x:DisplayGridlines/></x:WorksheetOptions>
            </x:ExcelWorksheet>
          </x:ExcelWorksheets>
        </x:ExcelWorkbook>
      </xml>
      <![endif]-->
      <style>
        body { font-family: Arial, sans-serif; direction: rtl; }
        th   { font-weight: bold; }
      </style>
    </head>
    <body>
      <div id="sheet1">${sheetLog}</div>
      <div id="sheet2" style="page-break-before:always">${sheetNutrition}</div>
    </body>
    </html>`;

  /* ── Trigger download ── */
  const blob = new Blob([workbook], { type: "application/vnd.ms-excel;charset=utf-8" });
  const url  = URL.createObjectURL(blob);
  const a    = document.createElement("a");
  a.href     = url;
  a.download = `meal-log-${dateISO}.xls`;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);

  showToast(`✓ تم تصدير السجل (${dateISO}.xls)`);
}

/* ══════════════════════════════════════════════
   THEME TOGGLE — Dark / Light Mode
══════════════════════════════════════════════ */
function applyTheme(mode, save = true) {
  const isLight = mode === 'light';

  /* Smooth transition flash */
  document.body.style.transition = 'background .3s ease, color .3s ease';
  setTimeout(() => { document.body.style.transition = ''; }, 400);

  document.body.classList.toggle('light-mode', isLight);

  const icon  = document.getElementById('themeIcon');
  const label = document.getElementById('themeLabel');

  if (icon && label) {
    if (isLight) {
      /* Show moon icon → click to go dark */
      icon.innerHTML = '<path d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z"/>';
      label.textContent = 'داكن';
    } else {
      /* Show sun icon → click to go light */
      icon.innerHTML = '<circle cx="12" cy="12" r="5"/><line x1="12" y1="1" x2="12" y2="3"/><line x1="12" y1="21" x2="12" y2="23"/><line x1="4.22" y1="4.22" x2="5.64" y2="5.64"/><line x1="18.36" y1="18.36" x2="19.78" y2="19.78"/><line x1="1" y1="12" x2="3" y2="12"/><line x1="21" y1="12" x2="23" y2="12"/><line x1="4.22" y1="19.78" x2="5.64" y2="18.36"/><line x1="18.36" y1="5.64" x2="19.78" y2="4.22"/>';
      label.textContent = 'فاتح';
    }
  }

  if (save) localStorage.setItem('mealplanner_theme', mode);
}

function toggleTheme() {
  const isLight = document.body.classList.contains('light-mode');
  applyTheme(isLight ? 'dark' : 'light');
}

/* Init theme after applyTheme is defined */
(function initTheme() {
  const saved = localStorage.getItem('mealplanner_theme') || 'dark';
  applyTheme(saved, false);
})();

/* ══════════════════════════════════════════════
   UX ENHANCEMENTS — JavaScript
══════════════════════════════════════════════ */

/* ── Meal section collapse ── */
function toggleMealCollapse(headerEl, e) {
  // Don't collapse when clicking buttons inside the header
  const ev = e || window.event;
  if (ev && ev.target && ev.target.closest('button')) return;
  const section = headerEl.closest('.meal-section');
  if (!section) return;
  section.classList.toggle('collapsed');
  // Save state
  const meal = section.dataset.meal;
  if (meal) {
    const collapsed = section.classList.contains('collapsed');
    try { localStorage.setItem('meal_collapsed_' + meal, collapsed ? '1' : '0'); } catch(e) {}
  }
}

// Restore collapse state on load
document.addEventListener('DOMContentLoaded', () => {
  document.querySelectorAll('.meal-section[data-meal]').forEach(section => {
    const meal = section.dataset.meal;
    try {
      if (localStorage.getItem('meal_collapsed_' + meal) === '1') {
        section.classList.add('collapsed');
      }
    } catch(e) {}
  });
});

/* ── Header calorie progress bar ── */
function updateHeaderCalBar() {
  const fill = document.getElementById('headerCalBarFill');
  if (!fill) return;
  const consumed  = parseInt(document.querySelector('[data-stat="consumed"]')?.textContent) || 0;
  const target    = parseInt(document.querySelector('[data-stat="target"]')?.textContent)   || 1;
  const pct = Math.min((consumed / target) * 100, 100);
  fill.style.width = pct + '%';
  fill.classList.toggle('over', consumed > target);
}

/* ── Stat value pop animation ── */
function popStatValue(statName) {
  const el = document.querySelector(`[data-stat="${statName}"]`);
  if (!el) return;
  el.classList.remove('pop');
  void el.offsetWidth; // reflow
  el.classList.add('pop');
  setTimeout(() => el.classList.remove('pop'), 400);
}

/* ── Override updateUI to add UX touches ── */
const _origRenderAll = null; // renderAll not defined in this version

/* ── Smooth-scroll to section when clicking stat cells ── */
document.addEventListener('DOMContentLoaded', () => {
  // Hook into stat updates via MutationObserver
  document.querySelectorAll('[data-stat]').forEach(el => {
    const obs = new MutationObserver(() => {
      el.classList.remove('pop');
      void el.offsetWidth;
      el.classList.add('pop');
      setTimeout(() => el.classList.remove('pop'), 400);
      updateHeaderCalBar();
    });
    obs.observe(el, { childList: true, characterData: true, subtree: true });
  });

  // Flash meal cal badge on update
  document.querySelectorAll('[data-field="cal-badge"]').forEach(el => {
    new MutationObserver(() => {
      el.classList.remove('flash');
      void el.offsetWidth;
      el.classList.add('flash');
      setTimeout(() => el.classList.remove('flash'), 600);
    }).observe(el, { childList: true, characterData: true, subtree: true });
  });

  // Bump meal item value boxes on update
  document.querySelectorAll('.meal-item__value[data-field="grams"]').forEach(el => {
    new MutationObserver(() => {
      const box = el.closest('.meal-item__value-box');
      if (!box) return;
      box.classList.remove('bump');
      void box.offsetWidth;
      box.classList.add('bump');
      setTimeout(() => box.classList.remove('bump'), 400);
    }).observe(el, { childList: true, characterData: true, subtree: true });
  });

  // Smooth-scroll to dashboard on stat cell click
  document.querySelectorAll('.stat-cell--consumed').forEach(cell => {
    cell.style.cursor = 'pointer';
    cell.addEventListener('click', () => {
      document.querySelector('.dashboard')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    });
  });
});
document.addEventListener('keydown', e => {
  if (e.target.tagName === 'INPUT' || e.target.tagName === 'TEXTAREA' || e.target.tagName === 'SELECT') return;
  if (e.key === 'n' || e.key === 'N') openNewDayConfirm?.();
  if (e.key === 't' || e.key === 'T') toggleTheme?.();
  if (e.key === 'Escape') {
    document.querySelectorAll('.modal-overlay.open, .confirm-overlay.open, .picker-overlay.open')
      .forEach(el => el.classList.remove('open'));
    closeAllDropdowns?.();
    closeJsonModal?.();
  }
});

/* ── Water bottle click sound-like haptic via vibration ── */
function waterHaptic() {
  if (navigator.vibrate) navigator.vibrate(15);
}
document.addEventListener('DOMContentLoaded', () => {
  document.querySelectorAll('.water-bottle-wrap').forEach(el => {
    el.addEventListener('click', waterHaptic);
  });
  const waterAddBtn = document.querySelector('.water-ctrl-btn');
  if (waterAddBtn) waterAddBtn.addEventListener('click', waterHaptic);
});

/* ══════════════════════════════════════════════════════════════
   JSON BACKUP & RESTORE SYSTEM
   ══════════════════════════════════════════════════════════════
   Exports a structured JSON with a type discriminator so the
   importer can validate and merge selectively.

   Schema:
   {
     type:      "mealplanner-backup",
     version:   1,
     exportedAt: ISO timestamp,
     scope:     "full" | "today" | "history" | "customMeals" | "userFoods",
     today?:    { date, entries: { meal: [{eid, fid, grams}] } },
     history?:  [ ...day objects ],
     customMeals?: [ ...custom meal objects ],
     userFoods?: [ ...user-defined food objects ],
   }
   ══════════════════════════════════════════════════════════════ */

/* ─── Modal open / close / tabs ─────────────────────────────── */
function openJsonModal() {
  switchJsonTab('export');
  document.getElementById('jsonImportText').value = '';
  document.getElementById('jsonImportWarning').classList.remove('show');
  document.getElementById('jsonModal').classList.add('open');
}

function closeJsonModal() {
  document.getElementById('jsonModal').classList.remove('open');
}

function switchJsonTab(tab) {
  const isExport = tab === 'export';
  document.getElementById('jsonTabExport').classList.toggle('active', isExport);
  document.getElementById('jsonTabImport').classList.toggle('active', !isExport);
  document.getElementById('jsonPanelExport').style.display = isExport ? '' : 'none';
  document.getElementById('jsonPanelImport').style.display = isExport ? 'none' : '';
  if (!isExport) {
    document.getElementById('jsonImportWarning').classList.add('show');
  }
}

/* ─── Helpers ────────────────────────────────────────────────── */
function _jsonDownload(obj, filename) {
  const json = JSON.stringify(obj, null, 2);
  const blob = new Blob([json], { type: 'application/json;charset=utf-8' });
  const url  = URL.createObjectURL(blob);
  const a    = document.createElement('a');
  a.href     = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

function _jsonSerialiseToday() {
  const entries = {};
  MEALS.forEach(meal => {
    entries[meal] = FoodLog.entries[meal].map(({ id, food, grams }) => ({
      eid: id, fid: food.id, grams,
      /* embed food snapshot for portability */
      foodSnapshot: {
        nameAr: food.nameAr, nameEn: food.nameEn, emoji: food.emoji,
        cal: food.cal, protein: food.protein, fat: food.fat,
        carbs: food.carbs, isVeg: food.isVeg,
      },
    }));
  });
  return { date: Storage.todayISO(), entries };
}

/* ─── EXPORT functions ───────────────────────────────────────── */
function jsonExportToday() {
  const payload = {
    type: 'mealplanner-backup', version: 1,
    exportedAt: new Date().toISOString(),
    scope: 'today',
    today: _jsonSerialiseToday(),
  };
  _jsonDownload(payload, `mealplanner-today-${Storage.todayISO()}.json`);
  showToast('✓ تم تصدير سجل اليوم كـ JSON');
  closeJsonModal();
}

function jsonExportHistory() {
  const days = HistoryDB.getAll();
  const payload = {
    type: 'mealplanner-backup', version: 1,
    exportedAt: new Date().toISOString(),
    scope: 'history',
    history: days,
  };
  _jsonDownload(payload, `mealplanner-history-${Storage.todayISO()}.json`);
  showToast(`✓ تم تصدير ${days.length} يوم من السجل`);
  closeJsonModal();
}

function jsonExportCustomMeals() {
  const meals = CustomMealDB.getAll();
  const payload = {
    type: 'mealplanner-backup', version: 1,
    exportedAt: new Date().toISOString(),
    scope: 'customMeals',
    customMeals: meals,
  };
  _jsonDownload(payload, `mealplanner-customeals-${Storage.todayISO()}.json`);
  showToast(`✓ تم تصدير ${meals.length} وجبة مركبة`);
  closeJsonModal();
}

function jsonExportUserFoods() {
  const foods = (_fdbUserFoods || []);
  const payload = {
    type: 'mealplanner-backup', version: 1,
    exportedAt: new Date().toISOString(),
    scope: 'userFoods',
    userFoods: foods,
  };
  _jsonDownload(payload, `mealplanner-userfoods-${Storage.todayISO()}.json`);
  showToast(`✓ تم تصدير ${foods.length} طعام مخصص`);
  closeJsonModal();
}

function jsonExportAll() {
  const payload = {
    type: 'mealplanner-backup', version: 1,
    exportedAt: new Date().toISOString(),
    scope: 'full',
    today: _jsonSerialiseToday(),
    history: HistoryDB.getAll(),
    customMeals: CustomMealDB.getAll(),
    userFoods: _fdbUserFoods || [],
  };
  _jsonDownload(payload, `mealplanner-full-backup-${Storage.todayISO()}.json`);
  showToast('✓ تم تصدير نسخة احتياطية كاملة');
  closeJsonModal();
}

/* ─── IMPORT functions ───────────────────────────────────────── */
function jsonHandleFileImport(event) {
  const file = event.target.files[0];
  if (!file) return;
  const reader = new FileReader();
  reader.onload = (e) => {
    document.getElementById('jsonImportText').value = e.target.result;
    showToast(`📁 تم تحميل: ${file.name}`);
  };
  reader.onerror = () => showToast('⚠️ تعذّر قراءة الملف');
  reader.readAsText(file);
  /* Reset so same file can be re-selected */
  event.target.value = '';
}

function jsonImportFromText() {
  const raw = document.getElementById('jsonImportText').value.trim();
  if (!raw) { showToast('⚠️ أدخل JSON أولاً'); return; }

  let data;
  try {
    data = JSON.parse(raw);
  } catch(e) {
    showToast('⚠️ JSON غير صالح — تحقق من التنسيق');
    return;
  }

  /* Validate */
  if (data.type !== 'mealplanner-backup') {
    showToast('⚠️ هذا الملف ليس نسخة احتياطية من Meal Planner');
    return;
  }

  const scope = data.scope || 'full';
  let imported = [];

  try {
    /* ── Import today's food log ── */
    if (data.today && (scope === 'full' || scope === 'today')) {
      const todayData = data.today;
      /* Build a lookup from user foods + built-in foodDB */
      const allFoods = {};
      foodDB.forEach(f => (allFoods[f.id] = f));
      (_fdbUserFoods || []).forEach(f => (allFoods[f.id] = f));

      MEALS.forEach(meal => {
        const rows = (todayData.entries || {})[meal] || [];
        FoodLog.entries[meal] = rows.map(({ eid, fid, grams, foodSnapshot }) => {
          /* Try to resolve from DB; fall back to embedded snapshot */
          let food = allFoods[fid];
          if (!food && foodSnapshot) {
            food = { id: fid, ...foodSnapshot };
          }
          if (!food) return null;
          return { id: eid || Date.now(), food, grams };
        }).filter(Boolean);
        FoodLog._syncMealMacrosQuiet(meal);
        renderFoodLog(meal);
        syncResetBtn(meal);
      });
      updateAll();
      Storage.save();
      imported.push('سجل اليوم');
    }

    /* ── Import history ── */
    if (data.history && Array.isArray(data.history) &&
        (scope === 'full' || scope === 'history')) {
      /* Merge: keep existing days not in import */
      const existingDays = HistoryDB.getAll();
      const importedDates = new Set(data.history.map(d => d.date));
      const merged = [
        ...data.history,
        ...existingDays.filter(d => !importedDates.has(d.date)),
      ].sort((a, b) => b.date.localeCompare(a.date));
      /* Persist via HistoryDB internals — use private key directly */
      try {
        localStorage.setItem('mealplanner_history_v1', JSON.stringify(merged));
      } catch(e) {}
      _historyUpdateFab();
      imported.push(`السجل التاريخي (${data.history.length} يوم)`);
    }

    /* ── Import custom meals ── */
    if (data.customMeals && Array.isArray(data.customMeals) &&
        (scope === 'full' || scope === 'customMeals')) {
      data.customMeals.forEach(m => CustomMealDB.save(m));
      renderCustomMealsSection();
      imported.push(`الوجبات المركبة (${data.customMeals.length})`);
    }

    /* ── Import user foods ── */
    if (data.userFoods && Array.isArray(data.userFoods) &&
        (scope === 'full' || scope === 'userFoods')) {
      data.userFoods.forEach(f => {
        if (!_fdbUserFoods.find(x => x.id === f.id)) {
          _fdbUserFoods.push(f);
          if (!foodDB.find(x => x.id === f.id)) foodDB.push(f);
        }
      });
      saveFoodDatabase();
      fdbRefreshBuilderSelect();
      imported.push(`الأطعمة المخصصة (${data.userFoods.length})`);
    }

    if (imported.length) {
      showToast(`✓ تم استيراد: ${imported.join(' · ')}`);
      document.getElementById('jsonImportText').value = '';
      closeJsonModal();
    } else {
      showToast('⚠️ لم يتم استيراد أي بيانات — تحقق من نوع الملف');
    }
  } catch(err) {
    console.error('JSON import error:', err);
    showToast('⚠️ حدث خطأ أثناء الاستيراد: ' + err.message);
  }
}

/* Close JSON modal on overlay click */
document.addEventListener('DOMContentLoaded', () => {
  const m = document.getElementById('jsonModal');
  if (m) m.addEventListener('click', e => { if (e.target === m) closeJsonModal(); });
});

/* ══════════════════════════════════════════════════════════════ */

/* ── Init header bar on load ── */
window.addEventListener('load', () => {
  setTimeout(updateHeaderCalBar, 100);
});