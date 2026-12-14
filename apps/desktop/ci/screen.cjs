// Mostra o tamanho da tela do computador de teste (os testes de interface dependem dele).
const { app, screen } = require("electron");
app.whenReady().then(() => {
  const d = screen.getPrimaryDisplay();
  console.log("tela:", JSON.stringify(d.size), "| área útil:", JSON.stringify(d.workAreaSize), "| escala:", d.scaleFactor);
  app.quit();
});
