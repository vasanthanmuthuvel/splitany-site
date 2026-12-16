const tabList = document.querySelector('[data-mobile-tabs]');

if (tabList) {
  const sectionSelect = tabList.querySelector('[data-section-select]');
  const media = window.matchMedia('(max-width: 900px)');

  if (sectionSelect) {
    const panels = [...sectionSelect.options].map((option) => document.getElementById(option.value));
    let activePanel = document.getElementById(sectionSelect.value);

    if (!panels.length || panels.some((panel) => !panel) || !activePanel) {
      throw new Error('Mobile section select must have a matching panel for every option.');
    }

    function updateSections() {
      tabList.hidden = !media.matches;
      panels.forEach((panel) => {
        panel.hidden = media.matches && panel !== activePanel;
      });
    }

    sectionSelect.addEventListener('change', () => {
      activePanel = document.getElementById(sectionSelect.value);
      updateSections();
      window.scrollTo({ top: tabList.getBoundingClientRect().top + window.scrollY, behavior: 'smooth' });
    });

    media.addEventListener('change', updateSections);
    updateSections();
  } else {
    const tabs = [...tabList.querySelectorAll('[role="tab"][data-tab]')];
    const panels = tabs.map((tab) => document.getElementById(tab.dataset.tab));
    let activeTab = tabs.find((tab) => tab.getAttribute('aria-selected') === 'true') ?? tabs[0];

    if (!tabs.length || panels.some((panel) => !panel)) {
      throw new Error('Mobile tab markup must have a matching panel for every tab.');
    }

    function updateTabs() {
      tabList.hidden = !media.matches;
      tabs.forEach((tab, index) => {
        const selected = tab === activeTab;
        tab.setAttribute('aria-selected', String(selected));
        tab.tabIndex = selected ? 0 : -1;
        panels[index].hidden = media.matches && !selected;
      });
    }

    function selectTab(tab) {
      activeTab = tab;
      updateTabs();
      if (media.matches) {
        window.scrollTo({ top: tabList.getBoundingClientRect().top + window.scrollY, behavior: 'smooth' });
      }
    }

    tabs.forEach((tab, index) => {
      tab.addEventListener('click', () => selectTab(tab));
      tab.addEventListener('keydown', (event) => {
        let nextIndex;
        if (event.key === 'ArrowRight') nextIndex = (index + 1) % tabs.length;
        else if (event.key === 'ArrowLeft') nextIndex = (index - 1 + tabs.length) % tabs.length;
        else if (event.key === 'Home') nextIndex = 0;
        else if (event.key === 'End') nextIndex = tabs.length - 1;
        else return;

        event.preventDefault();
        tabs[nextIndex].focus();
        selectTab(tabs[nextIndex]);
      });
    });

    media.addEventListener('change', updateTabs);
    updateTabs();
  }
}
