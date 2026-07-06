function escapeHTML(value) {
  return String(value ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#039;");
}

function showToast(message) {
  let toast = document.getElementById("toast");

  if (!toast) {
    toast = document.createElement("div");
    toast.id = "toast";
    toast.className = "toast";
    document.body.appendChild(toast);
  }

  toast.textContent = message;
  toast.classList.add("show");

  setTimeout(() => {
    toast.classList.remove("show");
  }, 3500);
}

function safeURL(value) {
  try {
    const url = new URL(String(value ?? ""), window.location.origin);
    if (url.protocol === "http:" || url.protocol === "https:") {
      return url.href;
    }
  } catch (error) {
    return "https://www.google.com";
  }

  return "https://www.google.com";
}

function getPageMaterialId() {
  const fromQuery = new URLSearchParams(window.location.search).get("id");
  return fromQuery || window.location.pathname.split("/").filter(Boolean).pop();
}

function getOutlineWeeks(studyAid) {
  return studyAid?.outlineWeeks || studyAid?.weeks || [];
}

function isOutlineKit(material) {
  return material?.documentType === "courseOutline" || getOutlineWeeks(material?.studyAid).length > 0;
}

function flattenQuestions(material) {
  const studyAid = material.studyAid || {};
  const questions = [...(studyAid.quizQuestions || [])];

  getOutlineWeeks(studyAid).forEach((week) => {
    (week.questions || []).forEach((question) => {
      questions.push({
        ...question,
        week: question.week || week.week,
        topic: question.topic || week.title,
      });
    });
  });

  return questions;
}

function renderKitSidebars() {
  const containers = document.querySelectorAll("[data-kit-list]");
  if (!containers.length) return;

  fetch("/api/materials")
    .then((res) => res.json())
    .then((materials) => {
      const html = materials.length
        ? materials
            .map(
              (material) => `
                <a class="kit-link" href="/kit/${material.id}">
                  <strong>${escapeHTML(material.courseCode)}</strong>
                  <span>${escapeHTML(material.courseTitle)}</span>
                </a>
              `
            )
            .join("")
        : `<p class="kit-empty">No saved kits yet.</p>`;

      containers.forEach((container) => {
        container.innerHTML = html;
      });
    })
    .catch(() => {
      containers.forEach((container) => {
        container.innerHTML = `<p class="kit-empty">Could not load kits.</p>`;
      });
    });
}

renderKitSidebars();

function setupSidebarToggle() {
  const sidebar = document.querySelector(".sidebar");
  const shell = document.querySelector(".app-shell");
  if (!sidebar || !shell) return;

  const button = document.createElement("button");
  button.type = "button";
  button.className = "sidebar-toggle";
  button.setAttribute("aria-label", "Toggle sidebar");
  button.setAttribute("aria-expanded", "true");
  button.innerHTML = "<span></span><span></span><span></span>";
  sidebar.prepend(button);

  sidebar.querySelectorAll(".sidebar-nav a").forEach((link) => {
    const label = link.textContent.trim();
    link.dataset.shortLabel = label.slice(0, 1).toUpperCase();
    link.setAttribute("title", label);
  });

  const savedState = localStorage.getItem("studyaidSidebarCollapsed");
  const setCollapsed = (isCollapsed) => {
    shell.classList.toggle("sidebar-collapsed", isCollapsed);
    button.setAttribute("aria-expanded", String(!isCollapsed));
    localStorage.setItem("studyaidSidebarCollapsed", String(isCollapsed));
  };

  setCollapsed(savedState === "true");

  button.addEventListener("click", () => {
    setCollapsed(!shell.classList.contains("sidebar-collapsed"));
  });
}

setupSidebarToggle();

const loginForm = document.getElementById("login-form");
if (loginForm) {
  loginForm.addEventListener("submit", (event) => {
    event.preventDefault();
    window.location.href = "/dashboard";
  });
}

const statsContainer = document.getElementById("stats-grid");
if (statsContainer) {
  fetch("/api/stats")
    .then((res) => res.json())
    .then((data) => {
      document.getElementById("stat-materials").textContent = data.materialsUploaded;
      document.getElementById("stat-flashcards").textContent = data.flashcardsGenerated;
      document.getElementById("stat-questions").textContent = data.quizQuestions;
      document.getElementById("stat-resources").textContent = data.resourcesFound;
      renderRecentUploads(data.recentMaterials);
    })
    .catch(() => {
      showToast("Could not load workspace stats.");
    });
}

function renderRecentUploads(materials) {
  const list = document.getElementById("recent-uploads-list");
  if (!list) return;

  if (!materials || materials.length === 0) {
    list.innerHTML = `
      <div class="empty-state">
        <span>No PDF analyses yet. Upload a material to build your first study kit.</span>
      </div>
    `;
    return;
  }

  list.innerHTML = materials
    .map((material) => {
      const title = escapeHTML(material.courseTitle);
      const code = escapeHTML(material.courseCode);
      const summary = escapeHTML(material.summary || "Study kit generated and ready for review.");
      const meta = `${escapeHTML(material.uploadedAt)} · ${material.flashcardsCount || 0} flashcards · ${material.questionsCount || 0} questions · ${material.resourcesCount || 0} resources`;

      return `
        <article class="upload-item">
          <div>
            <div class="upload-title">${title} <span>(${code})</span></div>
            <div class="upload-meta">${meta}</div>
            <div class="upload-summary">${summary}</div>
          </div>
          <a class="btn btn-outline btn-sm" href="/kit/${material.id}">Open kit</a>
        </article>
      `;
    })
    .join("");
}

const uploadForm = document.getElementById("upload-form");
if (uploadForm) {
  const fileInput = document.getElementById("file-input");
  const fileNameDisplay = document.getElementById("file-name-display");
  const submitBtn = document.getElementById("generate-btn");
  const generationOverlay = document.getElementById("generation-overlay");
  const generationTitle = document.getElementById("generation-title");
  const generationCopy = document.getElementById("generation-copy");
  let generationInterval;
  const generationMessages = [
    ["Reading your PDF", "Extracting clean text and separating the useful academic material."],
    ["Mapping the concepts", "Finding the ideas, definitions, and exam-worthy relationships."],
    ["Writing study assets", "Building flashcards, quiz prompts, lecturer questions, and a study plan."],
  ];

  fileInput.addEventListener("change", () => {
    const file = fileInput.files[0];
    fileNameDisplay.textContent = file ? `${file.name} selected` : "";
  });

  function setGenerating(isGenerating) {
    if (!generationOverlay) return;

    if (isGenerating) {
      let messageIndex = 0;
      generationOverlay.classList.add("show");
      generationTitle.textContent = generationMessages[0][0];
      generationCopy.textContent = generationMessages[0][1];
      generationInterval = setInterval(() => {
        messageIndex = (messageIndex + 1) % generationMessages.length;
        generationTitle.textContent = generationMessages[messageIndex][0];
        generationCopy.textContent = generationMessages[messageIndex][1];
      }, 2200);
      return;
    }

    clearInterval(generationInterval);
    generationOverlay.classList.remove("show");
  }

  uploadForm.addEventListener("submit", (event) => {
    event.preventDefault();

    submitBtn.disabled = true;
    submitBtn.textContent = "Extracting PDF and generating...";
    setGenerating(true);

    const formData = new FormData(uploadForm);

    fetch("/api/upload", {
      method: "POST",
      body: formData,
    })
      .then(async (res) => {
        const data = await res.json();
        if (!res.ok) {
          throw new Error(data.error || "Could not generate study kit.");
        }
        return data;
      })
      .then((data) => {
        renderStudyAid(data.studyAid, data.material);
        showToast("Study kit generated.");
      })
      .catch((error) => {
        showToast(error.message);
      })
      .finally(() => {
        setGenerating(false);
        submitBtn.disabled = false;
        submitBtn.textContent = "Generate study kit";
      });
  });
}

function renderList(containerId, items, renderer, emptyMessage) {
  const container = document.getElementById(containerId);
  if (!container) return;

  if (!items || items.length === 0) {
    container.innerHTML = `<div class="empty-state">${escapeHTML(emptyMessage)}</div>`;
    return;
  }

  container.innerHTML = items.map(renderer).join("");
}

function renderStudyAid(studyAid, material) {
  const resultsSection = document.getElementById("results-section");
  const title = document.getElementById("results-title");
  const subtitle = document.getElementById("results-subtitle");
  const sourceStats = document.getElementById("source-stats");
  const flashcardsLink = document.getElementById("open-flashcards-link");
  const quizLink = document.getElementById("open-quiz-link");
  const planLink = document.getElementById("open-plan-link");
  const flashcardsCard = document.getElementById("launch-flashcards-card");
  const quizCard = document.getElementById("launch-quiz-card");
  const planCard = document.getElementById("launch-plan-card");

  resultsSection.style.display = "block";
  resultsSection.classList.remove("is-visible");
  requestAnimationFrame(() => resultsSection.classList.add("is-visible"));
  title.textContent = `${material.courseCode}: ${material.courseTitle}`;
  subtitle.textContent = isOutlineKit(material)
    ? "Course outline detected. Open weekly review cards, cumulative quiz questions, or a calendar plan."
    : "Course note analyzed. Open the generated flashcards, quiz questions, or study plan.";

  const links = {
    kit: `/kit/${material.id}`,
    flashcards: `/flashcards/${material.id}`,
    quiz: `/quiz/${material.id}`,
    plan: `/study-plan/${material.id}`,
  };

  if (flashcardsLink) flashcardsLink.href = links.flashcards;
  if (quizLink) quizLink.href = links.quiz;
  if (planLink) planLink.href = links.plan;
  if (flashcardsCard) flashcardsCard.href = links.flashcards;
  if (quizCard) quizCard.href = links.quiz;
  if (planCard) planCard.href = links.plan;

  if (studyAid.sourceStats) {
    const extractor = studyAid.sourceStats.extractor || "PDF extractor";
    sourceStats.textContent = `${studyAid.sourceStats.charactersAnalyzed.toLocaleString()} characters analyzed with ${extractor}`;
  }

  resultsSection.scrollIntoView({ behavior: "smooth", block: "start" });
  renderKitSidebars();
}

const kitPreview = document.getElementById("kit-tool-preview");
if (kitPreview) {
  const materialId = getPageMaterialId();
  const title = document.getElementById("kit-title");
  const subtitle = document.getElementById("kit-subtitle");
  const tabs = document.querySelectorAll("[data-kit-tool]");
  const kicker = document.getElementById("kit-tool-kicker");
  const toolTitle = document.getElementById("kit-tool-title");
  const copy = document.getElementById("kit-tool-copy");
  const link = document.getElementById("kit-tool-link");
  let activeMaterial;

  function getToolMeta(tool) {
    const questionCount = flattenQuestions(activeMaterial).length;
    const weekCount = getOutlineWeeks(activeMaterial.studyAid).length;
    const flashcardCount = isOutlineKit(activeMaterial)
      ? weekCount
      : activeMaterial.studyAid?.flashcards?.length || 0;
    const planCount = isOutlineKit(activeMaterial)
      ? weekCount
      : activeMaterial.studyAid?.studyPlan?.length || 0;

    const meta = {
      flashcards: {
        kicker: "Flashcards",
        title: isOutlineKit(activeMaterial) ? "Weekly review cards" : "Review cards",
        copy: isOutlineKit(activeMaterial)
          ? `${flashcardCount} weekly cards with summaries, questions, and resource links.`
          : `${flashcardCount} flashcards for focused recall practice.`,
        href: `/flashcards/${activeMaterial.id}`,
      },
      quiz: {
        kicker: "Quiz Builder",
        title: "Practice questions",
        copy: `${questionCount} generated questions with answers for revision.`,
        href: `/quiz/${activeMaterial.id}`,
      },
      plan: {
        kicker: "Study Plan",
        title: "Calendar view",
        copy: `${planCount} planned study blocks based on the course structure.`,
        href: `/study-plan/${activeMaterial.id}`,
      },
    };

    return meta[tool];
  }

  function selectTool(tool) {
    if (!activeMaterial) return;
    const meta = getToolMeta(tool);
    tabs.forEach((tab) => tab.classList.toggle("active", tab.dataset.kitTool === tool));
    kicker.textContent = meta.kicker;
    toolTitle.textContent = meta.title;
    copy.textContent = meta.copy;
    link.href = meta.href;
    link.textContent = `Open ${meta.kicker}`;
  }

  fetch(`/api/materials/${materialId}`)
    .then(async (res) => {
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Could not load saved kit.");
      return data;
    })
    .then((material) => {
      activeMaterial = material;
      title.textContent = `${material.courseCode}: ${material.courseTitle}`;
      subtitle.textContent = isOutlineKit(material)
        ? "Course outline kit saved. Choose weekly cards, quiz practice, or the calendar plan."
        : "Course note kit saved. Choose flashcards, quiz practice, or the study plan.";
      selectTool("flashcards");
    })
    .catch((error) => {
      title.textContent = "Saved kit unavailable";
      copy.textContent = error.message;
    });

  tabs.forEach((tab) => {
    tab.addEventListener("click", () => selectTool(tab.dataset.kitTool));
  });
}

const deckPage = document.getElementById("flashcard-deck-page");
if (deckPage) {
  const materialId = getPageMaterialId();
  const section = document.getElementById("deck-section");
  const counter = document.getElementById("deck-counter");
  const progress = document.getElementById("deck-progress-bar");
  const weekToggle = document.getElementById("week-toggle");
  const course = document.getElementById("deck-course");
  const question = document.getElementById("deck-question");
  const answer = document.getElementById("deck-answer");
  const card = document.getElementById("presentation-card");
  const previousBtn = document.getElementById("prev-card-btn");
  const nextBtn = document.getElementById("next-card-btn");
  let cards = [];
  let index = 0;
  let timer;
  let mode = "flashcards";

  function showCard(nextIndex) {
    if (!cards.length) return;

    index = (nextIndex + cards.length) % cards.length;
    const active = cards[index];
    card.classList.remove("card-enter");
    card.classList.add("card-exit");

    setTimeout(() => {
      section.textContent = mode === "outline" ? "Weekly outline review" : "Flashcards";
      counter.textContent = `${index + 1} / ${cards.length}`;
      progress.style.width = `${((index + 1) / cards.length) * 100}%`;
      question.textContent = active.question || active.title || "Untitled card";
      answer.innerHTML = active.html || escapeHTML(active.answer || "No answer provided.");
      card.classList.remove("card-exit");
      card.classList.add("card-enter");
      renderWeekToggle();
    }, 180);

    resetTimer();
  }

  function nextCard() {
    showCard(index + 1);
  }

  function previousCard() {
    showCard(index - 1);
  }

  function resetTimer() {
    clearTimeout(timer);
    timer = setTimeout(nextCard, 30000);
  }

  function renderWeekToggle() {
    if (!weekToggle || mode !== "outline") {
      if (weekToggle) weekToggle.innerHTML = "";
      return;
    }

    weekToggle.innerHTML = cards
      .map(
        (cardItem, cardIndex) => `
          <button type="button" class="${cardIndex === index ? "active" : ""}" data-week-index="${cardIndex}">
            ${escapeHTML(cardItem.week || `Week ${cardIndex + 1}`)}
          </button>
        `
      )
      .join("");
  }

  function outlineWeekToCard(week) {
    const type = String(week.type || "teaching").toLowerCase();
    const isAssessment = type === "exam" || type === "test";
    const questions = (week.questions || [])
      .map(
        (item) => `
          <li>
            <strong>${escapeHTML(item.question || item)}</strong>
            ${item.answer ? `<span>${escapeHTML(item.answer)}</span>` : ""}
          </li>
        `
      )
      .join("");
    const resources = (week.resources || [])
      .map(
        (resource) => `
          <a href="${escapeHTML(safeURL(resource.link))}" target="_blank" rel="noopener noreferrer">
            ${escapeHTML(resource.title || "Resource")}
          </a>
        `
      )
      .join("");

    return {
      week: week.week,
      title: `${week.week || "Week"}: ${week.title || "Course review"}`,
      question: `${week.week || "Week"}: ${week.title || "Course review"}`,
      html: `
        <div class="week-card-content">
          ${isAssessment ? `<p class="assessment-note">Assessment week. No new summary; use these as revision prompts from previous teaching weeks.</p>` : `<p>${escapeHTML(week.summary || "No summary returned for this week.")}</p>`}
          <div class="week-card-section">
            <span>Questions</span>
            <ul>${questions || "<li>No questions returned.</li>"}</ul>
          </div>
          <div class="week-card-section">
            <span>Resources</span>
            <div class="week-resource-list">${resources || "<p>No resources returned.</p>"}</div>
          </div>
        </div>
      `,
    };
  }

  fetch(`/api/materials/${materialId}`)
    .then(async (res) => {
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Could not load flashcards.");
      return data;
    })
    .then((material) => {
      mode = isOutlineKit(material) ? "outline" : "flashcards";
      cards = mode === "outline"
        ? getOutlineWeeks(material.studyAid).map(outlineWeekToCard)
        : material.studyAid?.flashcards || [];
      course.textContent = `${material.courseCode}: ${material.courseTitle}`;

      if (!cards.length) {
        question.textContent = "No review cards were generated for this material.";
        answer.textContent = "Go back to the analyzer and generate another study kit.";
        counter.textContent = "0 / 0";
        return;
      }

      showCard(0);
    })
    .catch((error) => {
      question.textContent = "Flashcard deck unavailable.";
      answer.textContent = error.message;
      showToast(error.message);
    });

  document.getElementById("deck-stage").addEventListener("click", (event) => {
    if (event.target.closest("button") || event.target.closest("a")) return;
    nextCard();
  });
  weekToggle.addEventListener("click", (event) => {
    const button = event.target.closest("[data-week-index]");
    if (!button) return;
    showCard(Number(button.dataset.weekIndex));
  });
  nextBtn.addEventListener("click", nextCard);
  previousBtn.addEventListener("click", previousCard);
  card.addEventListener("animationend", (event) => {
    if (event.animationName === "cardEnter") {
      card.classList.remove("card-enter");
    }
  });
  document.addEventListener("keydown", (event) => {
    if (event.key === "ArrowRight" || event.key === " ") nextCard();
    if (event.key === "ArrowLeft") previousCard();
  });
}

const quizList = document.getElementById("quiz-builder-list");
if (quizList) {
  const materialId = getPageMaterialId();
  const title = document.getElementById("quiz-title");
  const subtitle = document.getElementById("quiz-subtitle");
  const count = document.getElementById("quiz-count");
  const flashcardsLink = document.getElementById("quiz-flashcards-link");

  fetch(`/api/materials/${materialId}`)
    .then(async (res) => {
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Could not load quiz.");
      return data;
    })
    .then((material) => {
      const questions = flattenQuestions(material);
      title.textContent = `${material.courseCode}: ${material.courseTitle}`;
      subtitle.textContent = isOutlineKit(material)
        ? "Cumulative questions from the teaching weeks, including revision prompts from assessment weeks."
        : "Generated questions from the uploaded course note.";
      count.textContent = `${questions.length} questions`;
      flashcardsLink.href = `/flashcards/${material.id}`;

      if (!questions.length) {
        quizList.innerHTML = `<div class="empty-state">No quiz questions were generated.</div>`;
        return;
      }

      quizList.innerHTML = questions
        .map(
          (item, itemIndex) => `
            <details class="quiz-builder-item" ${itemIndex === 0 ? "open" : ""}>
              <summary>
                <span>${escapeHTML(item.week || item.difficulty || "Practice")}</span>
                <strong>${escapeHTML(item.question)}</strong>
              </summary>
              <p>${escapeHTML(item.answer || "No answer returned.")}</p>
            </details>
          `
        )
        .join("");
    })
    .catch((error) => {
      title.textContent = "Quiz unavailable";
      quizList.innerHTML = `<div class="empty-state">${escapeHTML(error.message)}</div>`;
    });
}

const calendar = document.getElementById("study-calendar");
if (calendar) {
  const materialId = getPageMaterialId();
  const title = document.getElementById("plan-title");
  const subtitle = document.getElementById("plan-subtitle");
  const quizLink = document.getElementById("plan-quiz-link");

  function getPlanItems(material) {
    const studyAid = material.studyAid || {};
    if (isOutlineKit(material)) {
      return getOutlineWeeks(studyAid).map((week, index) => ({
        label: week.week || `Week ${index + 1}`,
        focus: week.type === "exam" || week.type === "test"
          ? `${week.title || "Assessment"} revision`
          : week.title || "Weekly topic review",
        detail: week.summary || "Use the generated questions to revise previous teaching weeks.",
        type: week.type || "teaching",
      }));
    }

    return (studyAid.studyPlan || []).map((item, index) => ({
      label: item.day || `Day ${index + 1}`,
      focus: item.focus || item.step || "Study session",
      detail: item.source || item.why || item.duration || "Review generated material.",
      type: "study",
    }));
  }

  fetch(`/api/materials/${materialId}`)
    .then(async (res) => {
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Could not load study plan.");
      return data;
    })
    .then((material) => {
      const items = getPlanItems(material);
      title.textContent = `${material.courseCode}: ${material.courseTitle}`;
      subtitle.textContent = isOutlineKit(material)
        ? "Calendar generated from the weekly course outline."
        : "Calendar generated from the course note study plan.";
      quizLink.href = `/quiz/${material.id}`;

      if (!items.length) {
        calendar.innerHTML = `<div class="empty-state">No study plan was generated.</div>`;
        return;
      }

      calendar.innerHTML = items
        .map(
          (item) => `
            <article class="calendar-card ${escapeHTML(item.type)}">
              <span>${escapeHTML(item.label)}</span>
              <strong>${escapeHTML(item.focus)}</strong>
              <p>${escapeHTML(item.detail)}</p>
            </article>
          `
        )
        .join("");
    })
    .catch((error) => {
      title.textContent = "Study plan unavailable";
      calendar.innerHTML = `<div class="empty-state">${escapeHTML(error.message)}</div>`;
    });
}
