'use strict';

const filterButtons = [...document.querySelectorAll('.filter-btn')];
const phaseCards = [...document.querySelectorAll('.phase-card')];

for (const button of filterButtons) {
  button.addEventListener('click', () => {
    const filter = button.dataset.filter;
    for (const item of filterButtons) {
      const active = item === button;
      item.classList.toggle('active', active);
      item.setAttribute('aria-pressed', String(active));
    }
    for (const card of phaseCards) {
      card.classList.toggle('is-hidden', filter !== 'all' && card.dataset.status !== filter);
    }
  });
}