document.addEventListener("DOMContentLoaded", () => {
  const auth = window.siteAuth;
  const loginForm = document.getElementById("loginForm");
  const registerForm = document.getElementById("registerForm");
  const message = document.getElementById("loginMessage");
  if (!auth || !loginForm || !registerForm || !message) return;

  const tabs = {
    login: document.getElementById("loginTab"),
    register: document.getElementById("registerTab"),
  };
  const panels = {
    login: document.getElementById("loginPanel"),
    register: document.getElementById("registerPanel"),
  };

  function showMessage(text, type = "") {
    message.textContent = text;
    message.className = "login-message";
    if (type) message.classList.add("login-message--" + type);
  }

  function switchTab(tabName) {
    Object.entries(tabs).forEach(([name, tab]) => {
      const isActive = name === tabName;
      tab.setAttribute("aria-selected", String(isActive));
      tab.tabIndex = isActive ? 0 : -1;
      panels[name].hidden = !isActive;
    });
    showMessage("");
  }

  async function handleLogin(event) {
    event.preventDefault();
    const username = document.getElementById("loginUsername").value.trim();
    const password = document.getElementById("loginPassword").value;
    if (!username || !password) return;

    const submitButton = loginForm.querySelector('button[type="submit"]');
    if (submitButton.disabled) return;
    submitButton.disabled = true;
    showMessage("登录中...");
    try {
      const user = await auth.loginViaAPI(username, password);
      showMessage("欢迎，" + user.username + "，正在返回班史...", "success");
      window.setTimeout(() => {
        const redirect = new URLSearchParams(window.location.search).get("redirect");
        let target = "index.html";
        if (redirect && !redirect.startsWith("//") && !redirect.includes("\\")) {
          try {
            const url = new URL(redirect, window.location.href);
            if (url.origin === window.location.origin && /^https?:$/.test(url.protocol)) target = url.href;
          } catch { /* 使用默认首页 */ }
        }
        window.location.href = target;
      }, 400);
    } catch (error) {
      showMessage(`${error.message}。如使用旧版共享密码，请联系编纂委员会协助迁移账户。`, "error");
    } finally {
      submitButton.disabled = false;
    }
  }

  async function handleRegister(event) {
    event.preventDefault();
    const username = document.getElementById("registerUsername").value.trim();
    const password = document.getElementById("registerPassword").value;
    if (!username || !password) return;
    if (/[一-鿿]/.test(username)) {
      showMessage("用户名不能包含中文，请使用英文或拼音", "error");
      return;
    }

    const submitButton = registerForm.querySelector('button[type="submit"]');
    if (submitButton.disabled) return;
    submitButton.disabled = true;
    showMessage("注册中...");
    try {
      await auth.registerViaAPI(username, password);
      document.getElementById("loginUsername").value = username;
      document.getElementById("loginPassword").value = password;
      switchTab("login");
      showMessage("注册成功，请登录", "success");
    } catch (error) {
      showMessage(error.message, "error");
    } finally {
      submitButton.disabled = false;
    }
  }

  Object.entries(tabs).forEach(([name, tab]) => {
    tab.addEventListener("click", () => switchTab(name));
    tab.addEventListener("keydown", (event) => {
      if (event.key === "ArrowLeft" || event.key === "ArrowRight") {
        event.preventDefault();
        const nextTab = name === "login" ? "register" : "login";
        tabs[nextTab].focus();
        switchTab(nextTab);
      }
    });
  });
  loginForm.addEventListener("submit", handleLogin);
  registerForm.addEventListener("submit", handleRegister);
});
