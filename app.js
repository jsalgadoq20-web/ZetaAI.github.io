const estado = {
    usuario: null,
    chatActual: null,
    chats: [],
    adjuntos: [],
    instalacionPWA: null,
    reconocimientoVoz: null,
    autonomia: {
        activo: false,
        activando: false,
        reconocimiento: null,
        escuchando: false,
        hablando: false,
        procesando: false,
        pausaIntencional: false,
        temporizadorReinicio: null,
        temporizadorIniciativa: null,
        temporizadorActivacion: null,
        ultimoTexto: "",
        ultimoTextoEnviadoEn: 0,
        ultimaActividadVoz: 0,
        inicioAnunciado: false
    },
    streamRegistroFacial: null,
    fotosRegistroFacial: [],
    red: null,
    enviandoChat: false,
    chatSolicitud: null,
    busquedaChats: "",
    temporizadorBusquedaChats: null,
    remoto: {
        activo: false,
        soloLectura: true,
        boton: "left",
        dobleClic: false,
        temporizador: null,
        segundos: 0,
        arrastrando: false,
        movido: false,
        inicioX: 0,
        inicioY: 0,
        ultimoMovimiento: 0
    }
};

const $ = (selector) => document.querySelector(selector);
const $$ = (selector) => [...document.querySelectorAll(selector)];

function escapar(texto) {
    return String(texto ?? "")
        .replaceAll("&", "&amp;")
        .replaceAll("<", "&lt;")
        .replaceAll(">", "&gt;")
        .replaceAll('"', "&quot;")
        .replaceAll("'", "&#039;");
}

function contenidoConSaltos(texto) {
    return escapar(texto).replace(/\n/g, "<br>");
}

function htmlMensajeChat(rol, contenido, opciones = {}) {
    const esUsuario = rol === "user" || rol === "usuario";
    const claseExtra = opciones.claseExtra ? ` ${escapar(opciones.claseExtra)}` : "";
    const id = opciones.id ? ` id="${escapar(opciones.id)}"` : "";
    const copiar = !esUsuario && !opciones.sinCopiar
        ? '<button class="copiar-mensaje" type="button" data-copiar-mensaje title="Copiar respuesta">Copiar</button>'
        : "";
    return `<div${id} class="mensaje ${esUsuario ? "usuario" : "zeta"}${claseExtra}"><div class="contenido-mensaje">${contenidoConSaltos(contenido)}</div>${copiar}</div>`;
}

function htmlChatVacio() {
    return '<div class="mensaje-vacio">Escribe una pregunta para comenzar.</div>';
}

function insertarMensajeChat(rol, contenido, opciones = {}) {
    $("#mensajes-chat").insertAdjacentHTML("beforeend", htmlMensajeChat(rol, contenido, opciones));
}

function mostrarToast(mensaje, tiempo = 3000) {
    const toast = $("#toast");
    toast.textContent = mensaje;
    toast.classList.add("visible");
    clearTimeout(mostrarToast.temporizador);
    mostrarToast.temporizador = setTimeout(() => toast.classList.remove("visible"), tiempo);
}

async function api(ruta, opciones = {}) {
    const respuesta = await fetch(ruta, {
        credentials: "same-origin",
        ...opciones,
        headers: {
            ...(opciones.body instanceof FormData ? {} : {"Content-Type": "application/json"}),
            ...(opciones.headers || {})
        }
    });

    let datos = {};
    try { datos = await respuesta.json(); } catch (_) {}

    if (respuesta.status === 401) {
        mostrarAcceso();
        throw new Error(datos.detail || "Sesión cerrada.");
    }
    if (!respuesta.ok) throw new Error(datos.detail || "Ocurrió un error.");
    return datos;
}

function mostrarAcceso() {
    if (estado.autonomia?.activo || estado.autonomia?.activando) {
        desactivarModoAutonomo("", true);
    }
    detenerCamaraRegistroFacial();
    estado.usuario = null;
    document.body.classList.remove("chat-activo");
    $("#aplicacion").classList.add("oculto");
    $("#pantalla-registro-facial").classList.add("oculto");
    $("#pantalla-acceso").classList.remove("oculto");
}

function aplicarPreferencias(preferencias = {}) {
    const raiz = document.documentElement;
    const tema = preferencias.tema || "oscuro";
    const claroAutomatico = tema === "automatico" && window.matchMedia?.("(prefers-color-scheme: light)").matches;
    document.body.classList.toggle("tema-claro", tema === "claro" || claroAutomatico);
    document.body.classList.toggle("modo-compacto", Boolean(preferencias.modo_compacto));
    document.body.classList.toggle("sin-animaciones", preferencias.animaciones === false);
    raiz.style.setProperty("--morado", preferencias.color_principal || "#8067ff");
    raiz.style.setProperty("--avatar", preferencias.color_avatar || "#217fb8");
    raiz.style.setProperty("--panel-alpha", String(Math.max(35, Math.min(100, Number(preferencias.transparencia ?? 82))) / 100));
    raiz.style.setProperty("--blur", `${Math.max(0, Math.min(40, Number(preferencias.desenfoque ?? 14)))}px`);
    raiz.style.setProperty("--escala-texto", String(Math.max(80, Math.min(135, Number(preferencias.tamano_texto ?? 100))) / 100));
    $$(".avatar-emoji").forEach(elemento => elemento.textContent = preferencias.avatar_emoji || "🐱");
    const leer = $("#leer-respuestas");
    if (leer) leer.checked = preferencias.leer_respuestas !== false;
}

function mostrarAplicacion(usuario) {
    estado.usuario = usuario;
    aplicarPreferencias(usuario.preferencias || {});

    if (!usuario.rostro_registrado && !usuario.solo_web) {
        mostrarRegistroFacial(usuario);
        return;
    }

    detenerCamaraRegistroFacial();
    $("#pantalla-registro-facial").classList.add("oculto");
    $("#pantalla-acceso").classList.add("oculto");
    $("#aplicacion").classList.remove("oculto");
    $("#perfil-lateral").textContent = usuario.iniciales;
    $("#perfil-iniciales").textContent = usuario.iniciales;
    $("#perfil-nombre").textContent = usuario.nombre;
    $("#perfil-usuario").textContent = `@${usuario.usuario}`;
    $("#perfil-rol").textContent = usuario.rol;
    $("#perfil-nuevo-nombre").value = usuario.nombre;

    $$(".solo-admin").forEach(el => el.classList.toggle("oculto", usuario.rol !== "administrador"));
    $$(".permiso-usuario").forEach(el => el.classList.toggle("oculto", usuario.rol === "invitado"));

    if (usuario.rol === "administrador" && "Notification" in window && Notification.permission === "default") {
        setTimeout(() => Notification.requestPermission().catch(() => {}), 2500);
    }

    navegar("inicio");
    actualizarTodo();
}

// ============================================================
// REGISTRO FACIAL WEB
// ============================================================

const TOTAL_FOTOS_ROSTRO = 12;

function detenerCamaraRegistroFacial() {
    if (estado.streamRegistroFacial) {
        estado.streamRegistroFacial.getTracks().forEach(track => track.stop());
        estado.streamRegistroFacial = null;
    }
    const video = $("#video-registro-facial");
    if (video) video.srcObject = null;
}

function instruccionesFoto(indice) {
    if (indice < 3) return "Mira de frente.";
    if (indice < 5) return "Gira un poco la cabeza hacia la izquierda.";
    if (indice < 7) return "Gira un poco la cabeza hacia la derecha.";
    if (indice < 9) return "Mira levemente hacia arriba.";
    if (indice < 11) return "Mira levemente hacia abajo.";
    return "Mira de frente y sonríe suavemente.";
}

function crearMarcadoresFotos() {
    $("#marcadores-registro-facial").innerHTML = Array.from(
        {length: TOTAL_FOTOS_ROSTRO},
        (_, indice) => `<i data-marcador-foto="${indice}"></i>`
    ).join("");
}

function actualizarProgresoFacial() {
    const cantidad = Math.min(estado.fotosRegistroFacial.length, TOTAL_FOTOS_ROSTRO);
    $("#contador-registro-facial").textContent = `${cantidad} de ${TOTAL_FOTOS_ROSTRO} fotografías`;
    $("#barra-registro-facial").style.width = `${(cantidad / TOTAL_FOTOS_ROSTRO) * 100}%`;
    $$('[data-marcador-foto]').forEach((marcador, indice) => {
        marcador.classList.toggle("completa", indice < cantidad);
    });
    $("#enviar-fotos-faciales").disabled = cantidad !== TOTAL_FOTOS_ROSTRO;
    $("#instruccion-registro-facial").textContent = cantidad < TOTAL_FOTOS_ROSTRO
        ? instruccionesFoto(cantidad)
        : "Las 12 fotografías están listas para guardarse.";
}

function reiniciarRegistroFacial() {
    detenerCamaraRegistroFacial();
    estado.fotosRegistroFacial = [];
    $("#error-registro-facial").textContent = "";
    $("#sin-camara-registro").classList.remove("oculto");
    $("#iniciar-captura-facial").disabled = false;
    crearMarcadoresFotos();
    actualizarProgresoFacial();
}

function mostrarRegistroFacial(usuario) {
    estado.usuario = usuario;
    document.body.classList.remove("chat-activo");
    $("#pantalla-acceso").classList.add("oculto");
    $("#aplicacion").classList.add("oculto");
    $("#pantalla-registro-facial").classList.remove("oculto");
    reiniciarRegistroFacial();
}

function esperar(ms) {
    return new Promise(resolve => setTimeout(resolve, ms));
}

function fotoDesdeVideo(video, canvas, indice) {
    return new Promise((resolve, reject) => {
        const ancho = 640;
        const proporcion = video.videoHeight && video.videoWidth
            ? video.videoHeight / video.videoWidth
            : 0.75;
        canvas.width = ancho;
        canvas.height = Math.round(ancho * proporcion);
        const contexto = canvas.getContext("2d");
        contexto.drawImage(video, 0, 0, canvas.width, canvas.height);
        canvas.toBlob(blob => {
            if (!blob) {
                reject(new Error("No se pudo crear la fotografía."));
                return;
            }
            resolve(new File([blob], `rostro_${String(indice + 1).padStart(2, "0")}.jpg`, {type: "image/jpeg"}));
        }, "image/jpeg", 0.88);
    });
}

async function subirFotosFaciales() {
    if (estado.fotosRegistroFacial.length !== TOTAL_FOTOS_ROSTRO) {
        $("#error-registro-facial").textContent = "Debes completar las 12 fotografías.";
        return;
    }

    const boton = $("#enviar-fotos-faciales");
    boton.disabled = true;
    $("#iniciar-captura-facial").disabled = true;
    $("#error-registro-facial").textContent = "Zeta está revisando y guardando las fotografías...";

    const formulario = new FormData();
    estado.fotosRegistroFacial.forEach(foto => formulario.append("fotos", foto));

    try {
        const datos = await api("/api/perfil/rostro", {method: "POST", body: formulario});
        $("#error-registro-facial").textContent = "Registro facial completado.";
        mostrarToast("Zeta ya puede reconocer tu rostro.", 4500);
        mostrarAplicacion(datos.usuario);
    } catch (error) {
        $("#error-registro-facial").textContent = error.message;
        $("#iniciar-captura-facial").disabled = false;
        boton.disabled = false;
    }
}

$("#iniciar-captura-facial").addEventListener("click", async () => {
    const error = $("#error-registro-facial");
    error.textContent = "";

    if (!navigator.mediaDevices?.getUserMedia) {
        error.textContent = "Este navegador no permite usar la cámara desde esta dirección. Usa las opciones manuales.";
        return;
    }

    try {
        reiniciarRegistroFacial();
        const stream = await navigator.mediaDevices.getUserMedia({
            video: {facingMode: "user", width: {ideal: 1280}, height: {ideal: 720}},
            audio: false
        });
        estado.streamRegistroFacial = stream;
        const video = $("#video-registro-facial");
        video.srcObject = stream;
        await video.play();
        $("#sin-camara-registro").classList.add("oculto");
        $("#iniciar-captura-facial").disabled = true;

        for (let indice = 0; indice < TOTAL_FOTOS_ROSTRO; indice += 1) {
            $("#instruccion-registro-facial").textContent = instruccionesFoto(indice);
            await esperar(indice === 0 ? 1600 : 850);
            const foto = await fotoDesdeVideo(video, $("#canvas-registro-facial"), indice);
            estado.fotosRegistroFacial.push(foto);
            actualizarProgresoFacial();
        }

        detenerCamaraRegistroFacial();
        $("#sin-camara-registro").classList.remove("oculto");
        await subirFotosFaciales();
    } catch (problema) {
        detenerCamaraRegistroFacial();
        $("#sin-camara-registro").classList.remove("oculto");
        $("#iniciar-captura-facial").disabled = false;
        error.textContent = "No pude usar la cámara del navegador. Prueba con las fotos manuales.";
    }
});

$("#foto-facial-manual").addEventListener("change", evento => {
    const foto = evento.target.files[0];
    if (foto && estado.fotosRegistroFacial.length < TOTAL_FOTOS_ROSTRO) {
        estado.fotosRegistroFacial.push(foto);
        actualizarProgresoFacial();
    }
    evento.target.value = "";
});

$("#fotos-faciales-archivo").addEventListener("change", evento => {
    const disponibles = TOTAL_FOTOS_ROSTRO - estado.fotosRegistroFacial.length;
    [...evento.target.files].slice(0, disponibles).forEach(foto => estado.fotosRegistroFacial.push(foto));
    actualizarProgresoFacial();
    evento.target.value = "";
});

$("#reiniciar-fotos-faciales").addEventListener("click", reiniciarRegistroFacial);
$("#enviar-fotos-faciales").addEventListener("click", subirFotosFaciales);


$("#omitir-registro-facial").addEventListener("click", async () => {
    const confirmar = window.confirm(
        "¿Quieres omitir el registro facial? Podrás usar Zeta desde la web, " +
        "pero la cámara física no podrá reconocerte hasta que registres tu rostro desde Ajustes."
    );

    if (!confirmar) return;

    const boton = $("#omitir-registro-facial");
    boton.disabled = true;
    $("#error-registro-facial").textContent = "Guardando tu cuenta como uso exclusivo de la web...";

    try {
        const datos = await api("/api/perfil/omitir-rostro", {method: "POST"});
        detenerCamaraRegistroFacial();
        $("#error-registro-facial").textContent = "";
        mostrarToast("Podrás registrar tu rostro más adelante desde Ajustes.", 4500);
        mostrarAplicacion(datos.usuario);
    } catch (error) {
        $("#error-registro-facial").textContent = error.message;
        boton.disabled = false;
    }
});

function cambiarPestanaAcceso(registro) {
    $("#tab-login").classList.toggle("activo", !registro);
    $("#tab-registro").classList.toggle("activo", registro);
    $("#form-login").classList.toggle("oculto", registro);
    $("#form-registro").classList.toggle("oculto", !registro);
    $("#error-acceso").textContent = "";
}

$("#tab-login").addEventListener("click", () => cambiarPestanaAcceso(false));
$("#tab-registro").addEventListener("click", () => cambiarPestanaAcceso(true));

$("#form-login").addEventListener("submit", async (evento) => {
    evento.preventDefault();
    try {
        const datos = await api("/api/login", {
            method: "POST",
            body: JSON.stringify({
                usuario: $("#login-usuario").value,
                contrasena: $("#login-contrasena").value
            })
        });
        mostrarAplicacion(datos.usuario);
    } catch (error) {
        $("#error-acceso").textContent = error.message;
    }
});

$("#form-registro").addEventListener("submit", async (evento) => {
    evento.preventDefault();
    try {
        const datos = await api("/api/registro", {
            method: "POST",
            body: JSON.stringify({
                nombre: $("#registro-nombre").value,
                usuario: $("#registro-usuario").value,
                contrasena: $("#registro-contrasena").value,
                confirmar_contrasena: $("#registro-confirmar").value
            })
        });
        mostrarAplicacion(datos.usuario);
    } catch (error) {
        $("#error-acceso").textContent = error.message;
    }
});

const titulos = {
    inicio: "Inicio", chat: "Chat", memoria: "Memoria", archivos: "Archivos",
    camara: "Cámara", remoto: "Control remoto", rostros: "Rostros", sistema: "Sistema", usuarios: "Usuarios",
    configuracion: "Ajustes", notificaciones: "Notificaciones", perfil: "Perfil"
};

async function navegar(nombre) {
    const boton = $(`[data-seccion="${nombre}"]`);
    if (!boton || boton.classList.contains("oculto")) return;

    $$(".seccion").forEach(s => s.classList.remove("activa"));
    $$(".boton-menu").forEach(b => b.classList.remove("activo"));
    $(`#seccion-${nombre}`).classList.add("activa");
    boton.classList.add("activo");
    $("#titulo-seccion").textContent = titulos[nombre] || "Zeta";
    document.body.classList.toggle("chat-activo", nombre === "chat");
    cerrarMenuPrincipalMovil();
    if (nombre !== "remoto") detenerVistaRemota();

    const cargadores = {
        chat: cargarChats,
        memoria: cargarMemoria,
        archivos: cargarArchivos,
        camara: cargarCamara,
        remoto: cargarControlRemoto,
        rostros: cargarRostros,
        sistema: cargarSistema,
        usuarios: cargarUsuarios,
        configuracion: cargarConfiguracion,
        notificaciones: cargarNotificaciones
    };
    if (cargadores[nombre]) await cargadores[nombre]();
}

$$('[data-seccion]').forEach(boton => boton.addEventListener("click", () => navegar(boton.dataset.seccion)));
$$('[data-ir]').forEach(boton => boton.addEventListener("click", () => navegar(boton.dataset.ir)));

async function actualizarEstado() {
    if (!estado.usuario) return;
    try {
        const datos = await api("/api/estado");
        $("#estado-conexion").textContent = "● Zeta conectada";
        $("#metrica-recuerdos").textContent = datos.recuerdos ?? 0;

        if (estado.usuario.rol === "administrador") {
            const sistema = datos.sistema || {};
            $("#metrica-cpu").textContent = sistema.disponible ? `${sistema.cpu}%` : "N/D";
            $("#metrica-ram").textContent = sistema.disponible ? `${sistema.ram}%` : "N/D";
            $("#metrica-disco").textContent = sistema.disponible ? `${sistema.disco_libre_gb} GB` : "N/D";
            $("#barra-cpu").style.width = `${sistema.cpu || 0}%`;
            $("#barra-ram").style.width = `${sistema.ram || 0}%`;
            $("#barra-disco").style.width = `${sistema.disco || 0}%`;
            $("#metrica-rostros").textContent = datos.personas_registradas ?? 0;
            $("#metrica-usuarios").textContent = datos.usuarios ?? 0;

            const visibles = Array.isArray(datos.personas_visibles) ? datos.personas_visibles : [];
            const personas = $("#personas-visibles");
            personas.innerHTML = visibles.length
                ? visibles.map(nombre => `<span>${escapar(nombre)}</span>`).join("")
                : '<span class="texto-suave">No veo a nadie.</span>';

            if ($("#seccion-camara").classList.contains("activa")) {
                $("#camara-sin-senal").classList.toggle("oculto", Boolean(datos.camara_web));
            }
        }
    } catch (_) {
        $("#estado-conexion").textContent = "● Sin conexión";
    }
}
async function actualizarTodo() {
    await Promise.allSettled([actualizarEstado(), cargarNotificaciones()]);
}

$("#boton-actualizar").addEventListener("click", actualizarTodo);
setInterval(actualizarEstado, 2500);
setInterval(cargarNotificaciones, 10000);

// ============================================================
// CHAT
// ============================================================

async function cargarChats() {
    const consulta = estado.busquedaChats.trim();
    const ruta = consulta ? `/api/chats?q=${encodeURIComponent(consulta)}` : "/api/chats";
    const datos = await api(ruta);
    estado.chats = datos.chats;
    renderChats();

    if (!estado.chatActual && !consulta) {
        if (estado.chats.length) await abrirChat(estado.chats[0].id);
        else await crearNuevoChat();
    }
}

function renderChats() {
    const lista = $("#lista-chats");
    if (!estado.chats.length) {
        lista.innerHTML = estado.busquedaChats.trim()
            ? '<p class="texto-suave resultado-vacio">No se encontraron conversaciones.</p>'
            : '<p class="texto-suave resultado-vacio">Todavía no hay conversaciones.</p>';
        return;
    }
    lista.innerHTML = estado.chats.map(chat => `
        <button class="item-chat ${chat.id === estado.chatActual ? "activo" : ""}" data-chat-id="${chat.id}">
            <b>${escapar(chat.titulo)}</b>
            <small>${chat.cantidad_mensajes || 0} mensajes</small>
        </button>
    `).join("");
    $$('[data-chat-id]').forEach(b => b.addEventListener("click", () => abrirChat(Number(b.dataset.chatId))));
}

function abrirHistorialMovil() {
    $("#historial-chat").classList.add("abierto");
    $("#fondo-historial-movil").classList.remove("oculto");
}

function cerrarHistorialMovil() {
    $("#historial-chat").classList.remove("abierto");
    $("#fondo-historial-movil").classList.add("oculto");
}

$("#abrir-historial-movil").addEventListener("click", abrirHistorialMovil);
$("#cerrar-historial-movil").addEventListener("click", cerrarHistorialMovil);
$("#fondo-historial-movil").addEventListener("click", cerrarHistorialMovil);

async function crearNuevoChat() {
    if (estado.enviandoChat) {
        mostrarToast("Espera o detén la respuesta actual antes de crear otro chat.");
        return;
    }
    estado.busquedaChats = "";
    $("#buscar-chats").value = "";
    const datos = await api("/api/chats", {method: "POST", body: JSON.stringify({titulo: "Nuevo chat"})});
    estado.chatActual = datos.chat.id;
    estado.chats.unshift(datos.chat);
    renderChats();
    $("#titulo-chat").textContent = "Nuevo chat";
    $("#mensajes-chat").innerHTML = htmlChatVacio();
    cerrarHistorialMovil();
}

async function abrirChat(chatId) {
    const datos = await api(`/api/chats/${chatId}`);
    estado.chatActual = chatId;
    $("#titulo-chat").textContent = datos.chat.titulo;
    $("#mensajes-chat").innerHTML = datos.mensajes.length
        ? datos.mensajes.map(m => htmlMensajeChat(m.rol, m.contenido)).join("")
        : htmlChatVacio();
    renderChats();
    cerrarHistorialMovil();
    desplazarChat();
}

function desplazarChat() {
    const caja = $("#mensajes-chat");
    caja.scrollTop = caja.scrollHeight;
}

$("#mensajes-chat").addEventListener("click", async evento => {
    const boton = evento.target.closest("[data-copiar-mensaje]");
    if (!boton) return;
    const texto = boton.closest(".mensaje")?.querySelector(".contenido-mensaje")?.innerText || "";
    try {
        await navigator.clipboard.writeText(texto);
        mostrarToast("Respuesta copiada.");
    } catch (_) {
        prompt("Copia la respuesta:", texto);
    }
});

$("#buscar-chats").addEventListener("input", evento => {
    estado.busquedaChats = evento.target.value;
    clearTimeout(estado.temporizadorBusquedaChats);
    estado.temporizadorBusquedaChats = setTimeout(() => cargarChats().catch(error => mostrarToast(error.message)), 250);
});

$("#nuevo-chat").addEventListener("click", crearNuevoChat);

$("#renombrar-chat").addEventListener("click", async () => {
    if (!estado.chatActual) return;
    const actual = $("#titulo-chat").textContent.trim();
    const titulo = prompt("Nuevo nombre para el chat:", actual)?.trim();
    if (!titulo || titulo === actual) return;
    try {
        await api(`/api/chats/${estado.chatActual}`, {method: "PUT", body: JSON.stringify({titulo})});
        $("#titulo-chat").textContent = titulo;
        await cargarChats();
        mostrarToast("Chat renombrado.");
    } catch (error) { mostrarToast(error.message); }
});

$("#exportar-chat-txt").addEventListener("click", () => {
    if (estado.chatActual) window.location.href = `/api/chats/${estado.chatActual}/exportar.txt`;
});

$("#exportar-chat-pdf").addEventListener("click", () => {
    if (estado.chatActual) window.location.href = `/api/chats/${estado.chatActual}/exportar.pdf`;
});

$("#eliminar-chat").addEventListener("click", async () => {
    if (!estado.chatActual) return;
    if (estado.enviandoChat && estado.chatSolicitud === estado.chatActual) {
        mostrarToast("Detén la respuesta antes de eliminar este chat.");
        return;
    }
    if (!confirm("¿Eliminar este chat permanentemente?")) return;
    await api(`/api/chats/${estado.chatActual}`, {method: "DELETE"});
    estado.chatActual = null;
    await cargarChats();
});

function cambiarEstadoEnvio(enviando, chatId = null) {
    estado.enviandoChat = enviando;
    estado.chatSolicitud = enviando ? chatId : null;
    $("#enviar-chat").disabled = enviando;
    $("#detener-chat").classList.toggle("oculto", !enviando);
    $("#archivo-chat").disabled = enviando;
}

$("#detener-chat").addEventListener("click", async () => {
    if (!estado.enviandoChat || !estado.chatSolicitud) return;
    $("#detener-chat").disabled = true;
    try {
        await api(`/api/chats/${estado.chatSolicitud}/detener`, {method: "POST"});
        mostrarToast("Deteniendo la respuesta…");
    } catch (error) {
        mostrarToast(error.message);
    } finally {
        $("#detener-chat").disabled = false;
    }
});

$("#form-chat").addEventListener("submit", async (evento) => {
    evento.preventDefault();
    const entrada = $("#entrada-chat");
    const mensaje = entrada.value.trim();
    if (!mensaje || !estado.chatActual) return;
    if (estado.enviandoChat) {
        mostrarToast("Ya hay una respuesta en curso. Puedes detenerla primero.");
        return;
    }

    const chatId = estado.chatActual;
    const idPensando = `pensando-${Date.now()}`;
    const adjuntos = estado.adjuntos.map(a => a.id);
    const desdeAutonomia = estado.autonomia.activo;
    let respuestaHablada = false;
    if (desdeAutonomia) {
        estado.autonomia.procesando = true;
        pausarEscuchaAutonomia();
        actualizarEstadoAutonomia("Zeta está pensando…", "activo");
    }
    $(".mensaje-vacio")?.remove();
    insertarMensajeChat("user", mensaje);
    insertarMensajeChat("assistant", "Zeta está pensando…", {id: idPensando, claseExtra: "pensando", sinCopiar: true});
    entrada.value = "";
    cambiarEstadoEnvio(true, chatId);
    desplazarChat();

    try {
        const datos = await api(`/api/chats/${chatId}/mensajes`, {
            method: "POST",
            body: JSON.stringify({mensaje, archivos: adjuntos})
        });
        $(`#${idPensando}`)?.remove();

        if (datos.detenida) {
            if (estado.chatActual === chatId) insertarMensajeChat("assistant", "Respuesta detenida.", {sinCopiar: true});
        } else if (estado.chatActual === chatId) {
            insertarMensajeChat("assistant", datos.respuesta);
            if (desdeAutonomia && estado.autonomia.activo) {
                await hablarAutonomia(datos.respuesta);
                respuestaHablada = true;
            } else if ($("#leer-respuestas").checked) {
                hablarEnNavegador(datos.respuesta);
            }
            if (datos.chat?.titulo) $("#titulo-chat").textContent = datos.chat.titulo;
        } else {
            mostrarToast("La respuesta quedó guardada en el chat donde la enviaste.", 4500);
        }

        estado.adjuntos = [];
        renderAdjuntos();
        await cargarChats();
    } catch (error) {
        $(`#${idPensando}`)?.remove();
        if (estado.chatActual === chatId) insertarMensajeChat("assistant", error.message, {sinCopiar: true});
        if (desdeAutonomia && estado.autonomia.activo) {
            actualizarEstadoAutonomia("No pude procesar lo que dijiste.", "error");
        }
    } finally {
        cambiarEstadoEnvio(false);
        desplazarChat();
        if (desdeAutonomia) {
            estado.autonomia.procesando = false;
            if (estado.autonomia.activo && !respuestaHablada) {
                estado.autonomia.pausaIntencional = false;
                iniciarEscuchaAutonomia();
                programarIniciativaAutonomia(false);
            }
        } else {
            entrada.focus();
        }
    }
});

$("#archivo-chat").addEventListener("change", async (evento) => {
    const archivo = evento.target.files[0];
    if (!archivo) return;
    const formulario = new FormData();
    formulario.append("archivo", archivo);
    try {
        const datos = await api("/api/archivos", {method: "POST", body: formulario});
        estado.adjuntos.push(datos.archivo);
        renderAdjuntos();
        mostrarToast("Archivo adjuntado.");
    } catch (error) { mostrarToast(error.message); }
    evento.target.value = "";
});

function renderAdjuntos() {
    $("#adjuntos-chat").innerHTML = estado.adjuntos.map((a, i) => `<span class="adjunto">📎 ${escapar(a.nombre)} <button data-quitar-adjunto="${i}">×</button></span>`).join("");
    $$('[data-quitar-adjunto]').forEach(b => b.addEventListener("click", () => {
        estado.adjuntos.splice(Number(b.dataset.quitarAdjunto), 1);
        renderAdjuntos();
    }));
}

function hablarEnNavegador(texto) {
    if (!("speechSynthesis" in window)) return;
    speechSynthesis.cancel();
    const voz = new SpeechSynthesisUtterance(texto);
    voz.lang = "es-CL";
    speechSynthesis.speak(voz);
}

function configurarMicrofonoWeb() {
    const Reconocimiento = window.SpeechRecognition || window.webkitSpeechRecognition;
    if (!Reconocimiento) {
        $("#boton-microfono-web").title = "El navegador no admite dictado";
        return;
    }
    const reconocimiento = new Reconocimiento();
    reconocimiento.lang = "es-CL";
    reconocimiento.interimResults = false;
    reconocimiento.onresult = evento => {
        $("#entrada-chat").value = evento.results[0][0].transcript;
    };
    reconocimiento.onerror = () => mostrarToast("No se pudo usar el micrófono del navegador.");
    estado.reconocimientoVoz = reconocimiento;
    $("#boton-microfono-web").addEventListener("click", () => {
        try { reconocimiento.start(); mostrarToast("Escuchando..."); } catch (_) {}
    });
}
configurarMicrofonoWeb();

// ============================================================
// LIBRE ALBEDRÍO / MODO AUTÓNOMO BETA
// ============================================================

function motorReconocimientoVoz() {
    return window.SpeechRecognition || window.webkitSpeechRecognition || null;
}

function actualizarCompatibilidadAutonomia() {
    const caja = $("#autonomia-compatibilidad");
    if (!caja) return;
    const compatible = Boolean(motorReconocimientoVoz()) && "speechSynthesis" in window;
    caja.classList.toggle("no-compatible", !compatible);
    let estadoCompatibilidad = compatible
        ? "Este navegador admite la experiencia de voz beta."
        : "Este navegador no admite reconocimiento de voz continuo. Prueba con Chrome o Edge actualizado.";
    if (!window.isSecureContext) {
        estadoCompatibilidad += " La conexión HTTP desde un teléfono puede bloquear el micrófono; si ocurre, será necesario habilitar HTTPS local.";
    }
    caja.dataset.compatibilidad = estadoCompatibilidad;
    caja.title = estadoCompatibilidad;
}

function mostrarCargaAutonomia(mostrar, texto = "Preparando el micrófono del dispositivo…") {
    const overlay = $("#autonomia-overlay");
    const etiqueta = $("#autonomia-overlay-texto");
    if (etiqueta) etiqueta.textContent = texto;
    overlay?.classList.toggle("oculto", !mostrar);
}

function actualizarEstadoAutonomia(texto, tipo = "") {
    const estadoAjuste = $("#autonomia-estado-ajuste");
    const estadoVoz = $("#autonomia-estado-voz");
    if (estadoAjuste) {
        estadoAjuste.textContent = texto;
        estadoAjuste.classList.toggle("activo", tipo === "activo");
        estadoAjuste.classList.toggle("error", tipo === "error");
    }
    if (estadoVoz) estadoVoz.textContent = texto;
}

function actualizarTranscripcionAutonomia(texto) {
    const elemento = $("#autonomia-transcripcion");
    if (elemento) elemento.textContent = texto || "Habla con naturalidad. Zeta responderá por voz.";
}

function aplicarVistaAutonomia(activo) {
    document.body.classList.toggle("modo-autonomo", activo);
    $("#panel-autonomia-voz")?.classList.toggle("oculto", !activo);
    $("#autonomia-indicador-global")?.classList.toggle("oculto", !activo);
    const interruptor = $("#interruptor-autonomia-beta");
    if (interruptor) interruptor.checked = activo;
}

function limpiarTemporizadoresAutonomia() {
    clearTimeout(estado.autonomia.temporizadorReinicio);
    clearTimeout(estado.autonomia.temporizadorIniciativa);
    clearTimeout(estado.autonomia.temporizadorActivacion);
    estado.autonomia.temporizadorReinicio = null;
    estado.autonomia.temporizadorIniciativa = null;
    estado.autonomia.temporizadorActivacion = null;
}

function pausarEscuchaAutonomia() {
    clearTimeout(estado.autonomia.temporizadorReinicio);
    estado.autonomia.pausaIntencional = true;
    estado.autonomia.escuchando = false;
    try { estado.autonomia.reconocimiento?.abort(); } catch (_) {}
}

function iniciarEscuchaAutonomia() {
    if ((!estado.autonomia.activo && !estado.autonomia.activando)
        || estado.autonomia.hablando
        || estado.autonomia.procesando
        || document.visibilityState === "hidden") return;

    estado.autonomia.pausaIntencional = false;
    try {
        estado.autonomia.reconocimiento?.start();
    } catch (_) {
        clearTimeout(estado.autonomia.temporizadorReinicio);
        estado.autonomia.temporizadorReinicio = setTimeout(() => {
            if (estado.autonomia.activo && !estado.autonomia.hablando && !estado.autonomia.procesando) {
                iniciarEscuchaAutonomia();
            }
        }, 500);
    }
}

function programarIniciativaAutonomia(inicial = false) {
    clearTimeout(estado.autonomia.temporizadorIniciativa);
    if (!estado.autonomia.activo) return;

    const demora = inicial
        ? 1800
        : 75000 + Math.floor(Math.random() * 60000);

    estado.autonomia.temporizadorIniciativa = setTimeout(() => {
        pedirIniciativaAutonomia(inicial).catch(error => {
            mostrarToast(error.message, 4500);
            if (estado.autonomia.activo) programarIniciativaAutonomia(false);
        });
    }, demora);
}

function textoEsComandoDesactivarAutonomia(texto) {
    const normalizado = String(texto || "")
        .toLowerCase()
        .normalize("NFD")
        .replace(/[\u0300-\u036f]/g, "")
        .replace(/[^a-z0-9 ]/g, " ")
        .replace(/\s+/g, " ")
        .trim();
    return [
        "desactiva libre albedrio",
        "desactiva el modo autonomo",
        "deten el modo autonomo",
        "apaga el modo autonomo",
        "zeta deja de escuchar"
    ].some(frase => normalizado.includes(frase));
}

function crearReconocimientoAutonomia() {
    const Reconocimiento = motorReconocimientoVoz();
    if (!Reconocimiento) return null;

    const reconocimiento = new Reconocimiento();
    reconocimiento.lang = "es-CL";
    reconocimiento.continuous = true;
    reconocimiento.interimResults = true;
    reconocimiento.maxAlternatives = 1;

    reconocimiento.onstart = () => {
        estado.autonomia.escuchando = true;
        estado.autonomia.pausaIntencional = false;

        if (estado.autonomia.activando) {
            clearTimeout(estado.autonomia.temporizadorActivacion);
            estado.autonomia.activando = false;
            estado.autonomia.activo = true;
            estado.autonomia.inicioAnunciado = true;
            mostrarCargaAutonomia(false);
            aplicarVistaAutonomia(true);
            actualizarEstadoAutonomia("Escuchando…", "activo");
            actualizarTranscripcionAutonomia("Micrófono activo. Puedes hablar ahora.");
            programarIniciativaAutonomia(true);
            mostrarToast("Modo Libre albedrío beta activado.", 4000);
        } else if (estado.autonomia.activo) {
            actualizarEstadoAutonomia("Escuchando…", "activo");
        }
    };

    reconocimiento.onresult = evento => {
        let parcial = "";
        let final = "";
        for (let indice = evento.resultIndex; indice < evento.results.length; indice += 1) {
            const texto = evento.results[indice][0]?.transcript?.trim() || "";
            if (evento.results[indice].isFinal) final += `${texto} `;
            else parcial += `${texto} `;
        }

        if (parcial.trim()) {
            estado.autonomia.ultimaActividadVoz = Date.now();
            actualizarTranscripcionAutonomia(parcial.trim());
        }
        final = final.trim();
        if (!final || estado.autonomia.procesando || estado.enviandoChat) return;

        const ahoraTexto = Date.now();
        if (final.toLowerCase() === estado.autonomia.ultimoTexto.toLowerCase()
            && ahoraTexto - estado.autonomia.ultimoTextoEnviadoEn < 8000) return;

        if (textoEsComandoDesactivarAutonomia(final)) {
            desactivarModoAutonomo("Modo autónomo desactivado por voz.");
            return;
        }

        estado.autonomia.ultimoTexto = final;
        estado.autonomia.ultimoTextoEnviadoEn = ahoraTexto;
        estado.autonomia.ultimaActividadVoz = ahoraTexto;
        actualizarTranscripcionAutonomia(`Tú: ${final}`);
        clearTimeout(estado.autonomia.temporizadorIniciativa);
        pausarEscuchaAutonomia();

        const entrada = $("#entrada-chat");
        entrada.value = final;
        $("#form-chat").dispatchEvent(new Event("submit", {bubbles: true, cancelable: true}));
    };

    reconocimiento.onerror = evento => {
        const error = evento.error || "desconocido";
        estado.autonomia.escuchando = false;

        if (error === "aborted" && estado.autonomia.pausaIntencional) return;
        if (error === "no-speech") {
            actualizarEstadoAutonomia("Escuchando…", "activo");
            return;
        }
        if (["not-allowed", "service-not-allowed", "audio-capture"].includes(error)) {
            desactivarModoAutonomo(
                "El navegador bloqueó el micrófono. Revisa el permiso del sitio e inténtalo nuevamente.",
                false,
                true
            );
            return;
        }

        actualizarEstadoAutonomia(`Error de micrófono: ${error}`, "error");
        if (estado.autonomia.activo) {
            clearTimeout(estado.autonomia.temporizadorReinicio);
            estado.autonomia.temporizadorReinicio = setTimeout(iniciarEscuchaAutonomia, 1200);
        }
    };

    reconocimiento.onend = () => {
        estado.autonomia.escuchando = false;
        if (estado.autonomia.pausaIntencional) return;
        if (estado.autonomia.activo && !estado.autonomia.hablando && !estado.autonomia.procesando) {
            clearTimeout(estado.autonomia.temporizadorReinicio);
            estado.autonomia.temporizadorReinicio = setTimeout(iniciarEscuchaAutonomia, 450);
        }
    };

    return reconocimiento;
}

function hablarAutonomia(texto) {
    return new Promise(resolve => {
        if (!estado.autonomia.activo || !("speechSynthesis" in window) || !texto) {
            resolve();
            return;
        }

        pausarEscuchaAutonomia();
        estado.autonomia.hablando = true;
        actualizarEstadoAutonomia("Zeta está hablando…", "activo");
        actualizarTranscripcionAutonomia(texto);
        speechSynthesis.cancel();

        const voz = new SpeechSynthesisUtterance(texto);
        voz.lang = "es-CL";
        voz.rate = 1;
        voz.pitch = 1;

        let finalizada = false;
        let temporizadorSeguridad = null;
        const terminar = () => {
            if (finalizada) return;
            finalizada = true;
            clearTimeout(temporizadorSeguridad);
            estado.autonomia.hablando = false;
            if (estado.autonomia.activo) {
                actualizarEstadoAutonomia("Escuchando…", "activo");
                actualizarTranscripcionAutonomia("Micrófono activo. Puedes responder.");
                estado.autonomia.pausaIntencional = false;
                setTimeout(iniciarEscuchaAutonomia, 350);
                programarIniciativaAutonomia(false);
            }
            resolve();
        };

        voz.onend = terminar;
        voz.onerror = terminar;
        temporizadorSeguridad = setTimeout(
            terminar,
            Math.max(6000, Math.min(30000, texto.length * 95 + 3500))
        );
        speechSynthesis.speak(voz);
    });
}

async function pedirIniciativaAutonomia(inicial = false) {
    if (!estado.autonomia.activo || estado.autonomia.procesando || estado.enviandoChat) return;
    if (Date.now() - estado.autonomia.ultimaActividadVoz < 5000) {
        programarIniciativaAutonomia(false);
        return;
    }
    if (document.visibilityState === "hidden") {
        programarIniciativaAutonomia(false);
        return;
    }
    if (!estado.chatActual) await crearNuevoChat();
    if (!estado.chatActual) return;

    const chatId = estado.chatActual;
    const idPensando = `autonomia-pensando-${Date.now()}`;
    estado.autonomia.procesando = true;
    pausarEscuchaAutonomia();
    cambiarEstadoEnvio(true, chatId);
    actualizarEstadoAutonomia("Zeta está pensando…", "activo");
    $(".mensaje-vacio")?.remove();
    insertarMensajeChat("assistant", "Zeta está pensando…", {
        id: idPensando,
        claseExtra: "pensando",
        sinCopiar: true
    });
    desplazarChat();

    try {
        const datos = await api(`/api/autonomia/${chatId}/mensaje`, {
            method: "POST",
            body: JSON.stringify({inicial})
        });
        $(`#${idPensando}`)?.remove();
        if (!datos.detenida && datos.respuesta) {
            if (estado.chatActual === chatId) insertarMensajeChat("assistant", datos.respuesta);
            if (datos.chat?.titulo) $("#titulo-chat").textContent = datos.chat.titulo;
            await cargarChats();
            await hablarAutonomia(datos.respuesta);
        }
    } catch (error) {
        $(`#${idPensando}`)?.remove();
        actualizarEstadoAutonomia("No pude iniciar una frase.", "error");
        mostrarToast(error.message, 4500);
    } finally {
        estado.autonomia.procesando = false;
        cambiarEstadoEnvio(false);
        desplazarChat();
        if (estado.autonomia.activo && !estado.autonomia.hablando) {
            estado.autonomia.pausaIntencional = false;
            iniciarEscuchaAutonomia();
            programarIniciativaAutonomia(false);
        }
    }
}

async function activarModoAutonomo() {
    if (estado.autonomia.activo || estado.autonomia.activando) return;
    actualizarCompatibilidadAutonomia();

    if (!motorReconocimientoVoz() || !("speechSynthesis" in window)) {
        aplicarVistaAutonomia(false);
        actualizarEstadoAutonomia("Este navegador no admite el modo autónomo por voz.", "error");
        mostrarToast("El navegador no admite reconocimiento de voz continuo.", 5000);
        return;
    }

    estado.autonomia.activando = true;
    estado.autonomia.inicioAnunciado = false;
    mostrarCargaAutonomia(true, "Solicitando permiso para usar el micrófono…");
    actualizarEstadoAutonomia("Solicitando permiso del micrófono…");

    try {
        await navegar("chat");
        if (!estado.chatActual) await crearNuevoChat();
        estado.autonomia.reconocimiento = crearReconocimientoAutonomia();
        if (!estado.autonomia.reconocimiento) throw new Error("Reconocimiento de voz no disponible.");

        estado.autonomia.temporizadorActivacion = setTimeout(() => {
            if (estado.autonomia.activando) {
                desactivarModoAutonomo(
                    "El micrófono no respondió. Revisa el permiso del navegador y vuelve a intentarlo.",
                    false,
                    true
                );
            }
        }, 15000);

        iniciarEscuchaAutonomia();
    } catch (error) {
        desactivarModoAutonomo(error.message, false, true);
    }
}

function desactivarModoAutonomo(mensaje = "Modo Libre albedrío beta desactivado.", silencioso = false, esError = false) {
    const estabaActivo = estado.autonomia.activo || estado.autonomia.activando;
    if (estabaActivo && estado.enviandoChat && estado.chatSolicitud) {
        fetch(`/api/chats/${estado.chatSolicitud}/detener`, {
            method: "POST",
            credentials: "same-origin",
            headers: {"Content-Type": "application/json"}
        }).catch(() => {});
    }
    estado.autonomia.activo = false;
    estado.autonomia.activando = false;
    estado.autonomia.escuchando = false;
    estado.autonomia.hablando = false;
    estado.autonomia.procesando = false;
    estado.autonomia.pausaIntencional = true;
    estado.autonomia.inicioAnunciado = false;
    estado.autonomia.ultimoTexto = "";
    estado.autonomia.ultimoTextoEnviadoEn = 0;
    estado.autonomia.ultimaActividadVoz = 0;
    limpiarTemporizadoresAutonomia();

    try { estado.autonomia.reconocimiento?.abort(); } catch (_) {}
    estado.autonomia.reconocimiento = null;
    try { speechSynthesis.cancel(); } catch (_) {}

    mostrarCargaAutonomia(false);
    aplicarVistaAutonomia(false);
    actualizarTranscripcionAutonomia("Habla con naturalidad. Zeta responderá por voz.");
    actualizarEstadoAutonomia(esError ? mensaje : "Desactivado", esError ? "error" : "");

    if (!silencioso && estabaActivo) mostrarToast(mensaje, 4500);
}

$("#interruptor-autonomia-beta")?.addEventListener("change", evento => {
    if (evento.target.checked) activarModoAutonomo();
    else desactivarModoAutonomo();
});
$("#cancelar-activacion-autonomia")?.addEventListener("click", () => {
    desactivarModoAutonomo("Activación cancelada.");
});
$("#desactivar-autonomia-chat")?.addEventListener("click", () => {
    desactivarModoAutonomo();
});
$("#autonomia-indicador-global")?.addEventListener("click", () => navegar("chat"));

document.addEventListener("visibilitychange", () => {
    if (!estado.autonomia.activo) return;
    if (document.visibilityState === "hidden") {
        pausarEscuchaAutonomia();
        actualizarEstadoAutonomia("Pausado mientras la pestaña está en segundo plano.");
    } else {
        estado.autonomia.pausaIntencional = false;
        actualizarEstadoAutonomia("Escuchando…", "activo");
        iniciarEscuchaAutonomia();
        programarIniciativaAutonomia(false);
    }
});

window.addEventListener("beforeunload", () => {
    if (estado.autonomia.activo || estado.autonomia.activando) {
        estado.autonomia.activo = false;
        try { estado.autonomia.reconocimiento?.abort(); } catch (_) {}
        try { speechSynthesis.cancel(); } catch (_) {}
    }
});

actualizarCompatibilidadAutonomia();

// ============================================================
// MEMORIA
// ============================================================

async function cargarMemoria() {
    const datos = await api("/api/memoria");
    $("#lista-recuerdos").innerHTML = datos.recuerdos.length
        ? datos.recuerdos.map(r => `<article class="item-lista"><div><strong>${escapar(r.clave)}</strong><p>${escapar(r.valor)}</p></div><div class="acciones-item"><button class="boton-peligro pequeno" data-eliminar-recuerdo="${encodeURIComponent(r.clave)}">Eliminar</button></div></article>`).join("")
        : '<p class="texto-suave">Todavía no tienes recuerdos guardados.</p>';
    $$('[data-eliminar-recuerdo]').forEach(b => b.addEventListener("click", async () => {
        if (!confirm("¿Eliminar este recuerdo?")) return;
        await api(`/api/memoria/${b.dataset.eliminarRecuerdo}`, {method: "DELETE"});
        cargarMemoria();
    }));
}

$("#form-recuerdo").addEventListener("submit", async evento => {
    evento.preventDefault();
    await api("/api/memoria", {method: "POST", body: JSON.stringify({clave: $("#recuerdo-clave").value, valor: $("#recuerdo-valor").value, categoria: "web"})});
    evento.target.reset();
    mostrarToast("Recuerdo guardado.");
    cargarMemoria();
});

// ============================================================
// ARCHIVOS
// ============================================================

async function subirArchivoGeneral(archivo) {
    const formulario = new FormData();
    formulario.append("archivo", archivo);
    await api("/api/archivos", {method: "POST", body: formulario});
    mostrarToast("Archivo guardado.");
    cargarArchivos();
}

$("#subida-archivo").addEventListener("change", evento => {
    if (evento.target.files[0]) subirArchivoGeneral(evento.target.files[0]);
    evento.target.value = "";
});

async function cargarArchivos() {
    const datos = await api("/api/archivos");
    $("#lista-archivos").innerHTML = datos.archivos.length
        ? datos.archivos.map(a => `<article class="item-lista"><div><strong>📎 ${escapar(a.nombre_original)}</strong><p>${Math.round(a.tamano / 1024)} KB · ${escapar(a.fecha)}</p></div><button class="boton-peligro pequeno" data-eliminar-archivo="${a.id}">Eliminar</button></article>`).join("")
        : '<p class="texto-suave">No has subido archivos.</p>';
    $$('[data-eliminar-archivo]').forEach(b => b.addEventListener("click", async () => {
        await api(`/api/archivos/${b.dataset.eliminarArchivo}`, {method: "DELETE"});
        cargarArchivos();
    }));
}

// ============================================================
// CÁMARA Y ROSTROS
// ============================================================

function cargarCamara() {
    const imagen = $("#stream-camara");
    imagen.src = `/api/camara/stream?ts=${Date.now()}`;
    imagen.onload = () => $("#camara-sin-senal").classList.add("oculto");
    imagen.onerror = () => $("#camara-sin-senal").classList.remove("oculto");
}

async function cargarRostros() {
    const datos = await api("/api/rostros");
    $("#lista-rostros").innerHTML = datos.rostros.length
        ? datos.rostros.map(r => `<article class="tarjeta rostro-card">${r.miniatura ? `<img src="/api/rostros/${encodeURIComponent(r.carpeta)}/foto/${encodeURIComponent(r.miniatura)}">` : '<div class="avatar-hero">🙂</div>'}<h4>${escapar(r.nombre)}</h4><p>${r.cantidad_fotos} fotos · vista ${r.veces_vista} veces</p><p>Última vez: ${escapar(r.ultima_vez || "Sin datos")}</p><div class="acciones-item"><button class="boton-secundario pequeno" data-reentrenar="${escapar(r.carpeta)}">Reentrenar</button><button class="boton-peligro pequeno" data-eliminar-rostro="${escapar(r.carpeta)}">Eliminar</button></div></article>`).join("")
        : '<p class="texto-suave">No hay rostros registrados.</p>';

    $$('[data-reentrenar]').forEach(b => b.addEventListener("click", async () => {
        try { await api(`/api/rostros/${encodeURIComponent(b.dataset.reentrenar)}/reentrenar`, {method: "POST"}); mostrarToast("Rostro reentrenado."); }
        catch (error) { mostrarToast(error.message); }
    }));
    $$('[data-eliminar-rostro]').forEach(b => b.addEventListener("click", async () => {
        if (!confirm("Esto eliminará la identidad y sus fotos. ¿Continuar?")) return;
        await api(`/api/rostros/${encodeURIComponent(b.dataset.eliminarRostro)}`, {method: "DELETE"});
        cargarRostros();
    }));
}

// ============================================================
// SISTEMA
// ============================================================

function textoServicio(activo, encendido = "Conectado", apagado = "Desconectado") {
    return activo ? encendido : apagado;
}

function fechaLegible(valor) {
    if (!valor) return "Sin copias";
    const fecha = new Date(valor);
    return Number.isNaN(fecha.getTime()) ? String(valor) : fecha.toLocaleString("es-CL");
}

async function cargarSistema() {
    if (!estado.usuario || estado.usuario.rol !== "administrador") return;
    try {
        const [datos, procesos] = await Promise.all([
            api("/api/diagnostico"),
            api("/api/sistema/procesos")
        ]);
        const d = datos.diagnostico || {};
        const respaldo = datos.respaldo || d.respaldo || {};
        $("#diag-ollama").textContent = textoServicio(d.ollama);
        $("#diag-camara").textContent = textoServicio(d.camara);
        $("#diag-microfono").textContent = textoServicio(d.microfono);
        $("#diag-remoto").textContent = textoServicio(d.control_remoto, "Activo", "Inactivo");
        $("#diag-respaldo").textContent = respaldo.correcto ? fechaLegible(respaldo.ultimo) : (respaldo.mensaje || "Sin copias");
        const error = d.ultimo_error;
        $("#diag-error").textContent = error ? `${error.origen}: ${error.mensaje}` : "Ninguno";
        $("#diag-error").title = error?.detalle || "";
        $("#lista-procesos").innerHTML = `<table><thead><tr><th>PID</th><th>Proceso</th><th>RAM %</th></tr></thead><tbody>${procesos.procesos.map(p => `<tr><td>${p.pid}</td><td>${escapar(p.nombre)}</td><td>${p.memoria}</td></tr>`).join("")}</tbody></table>`;
    } catch (error) {
        mostrarToast(error.message);
    }
}

$("#crear-respaldo").addEventListener("click", async () => {
    const boton = $("#crear-respaldo");
    boton.disabled = true;
    boton.textContent = "Creando copia…";
    try {
        const datos = await api("/api/respaldo", {method: "POST"});
        $("#diag-respaldo").textContent = fechaLegible(datos.respaldo?.ultimo);
        mostrarToast(`Copia creada en F:\\Backup\\Automaticas (${datos.respaldo?.tamano_mb ?? 0} MB).`, 5000);
    } catch (error) {
        mostrarToast(error.message);
    } finally {
        boton.disabled = false;
        boton.textContent = "Crear copia ahora";
    }
});

$$('[data-programa]').forEach(b => b.addEventListener("click", async () => {
    const datos = await api("/api/sistema/programa", {method: "POST", body: JSON.stringify({comando: b.dataset.programa})});
    mostrarToast(datos.respuesta);
}));
$$('[data-volumen]').forEach(b => b.addEventListener("click", () => api("/api/sistema/volumen", {method: "POST", body: JSON.stringify({accion: b.dataset.volumen})})));

async function energia(accion, palabra) {
    const confirmacion = prompt(`Escribe ${palabra} para confirmar:`);
    if (!confirmacion) return;
    const datos = await api("/api/sistema/energia", {method: "POST", body: JSON.stringify({accion, confirmacion})});
    mostrarToast(datos.mensaje);
}
$("#apagar-pc").addEventListener("click", () => energia("apagar", "APAGAR"));
$("#reiniciar-pc").addEventListener("click", () => energia("reiniciar", "REINICIAR"));
$("#cancelar-energia").addEventListener("click", () => energia("cancelar", "CANCELAR"));

// ============================================================
// USUARIOS
// ============================================================

async function cargarUsuarios() {
    const datos = await api("/api/admin/usuarios");
    $("#tabla-usuarios").innerHTML = `<table><thead><tr><th>Nombre</th><th>Usuario</th><th>Rol</th><th>Estado</th><th>Último acceso</th><th>Acciones</th></tr></thead><tbody>${datos.usuarios.map(u => `<tr><td>${escapar(u.nombre)}</td><td>@${escapar(u.usuario)}</td><td><select data-rol-usuario="${u.id}"><option ${u.rol === "administrador" ? "selected" : ""}>administrador</option><option ${u.rol === "usuario" ? "selected" : ""}>usuario</option><option ${u.rol === "invitado" ? "selected" : ""}>invitado</option></select></td><td>${u.activo ? "Activo" : "Bloqueado"}</td><td>${escapar(u.ultimo_acceso || "Nunca")}</td><td><button class="boton-secundario pequeno" data-bloquear="${u.id}" data-activo="${u.activo}">${u.activo ? "Bloquear" : "Activar"}</button><button class="boton-secundario pequeno" data-cerrar-sesiones-usuario="${u.id}">Cerrar sesiones</button><button class="boton-advertencia pequeno" data-clave="${u.id}">Nueva clave</button><button class="boton-peligro pequeno" data-eliminar-usuario="${u.id}">Eliminar</button></td></tr>`).join("")}</tbody></table>`;

    $$('[data-rol-usuario]').forEach(s => s.addEventListener("change", async () => {
        try { await api(`/api/admin/usuarios/${s.dataset.rolUsuario}/rol`, {method: "PUT", body: JSON.stringify({rol: s.value})}); mostrarToast("Rol actualizado."); }
        catch (error) { mostrarToast(error.message); cargarUsuarios(); }
    }));
    $$('[data-bloquear]').forEach(b => b.addEventListener("click", async () => {
        try { await api(`/api/admin/usuarios/${b.dataset.bloquear}/estado`, {method: "PUT", body: JSON.stringify({activo: b.dataset.activo !== "true"})}); cargarUsuarios(); }
        catch (error) { mostrarToast(error.message); }
    }));
    $$('[data-cerrar-sesiones-usuario]').forEach(b => b.addEventListener("click", async () => {
        if (!confirm("¿Cerrar las sesiones abiertas de esta cuenta?")) return;
        try {
            const datos = await api(`/api/admin/usuarios/${b.dataset.cerrarSesionesUsuario}/cerrar-sesiones`, {method: "POST"});
            mostrarToast(datos.mensaje);
        } catch (error) { mostrarToast(error.message); }
    }));
    $$('[data-clave]').forEach(b => b.addEventListener("click", async () => {
        const contrasena = prompt("Escribe la nueva contraseña (mínimo 8 caracteres):");
        if (!contrasena) return;
        try { await api(`/api/admin/usuarios/${b.dataset.clave}/contrasena`, {method: "PUT", body: JSON.stringify({contrasena})}); mostrarToast("Contraseña restablecida."); }
        catch (error) { mostrarToast(error.message); }
    }));
    $$('[data-eliminar-usuario]').forEach(b => b.addEventListener("click", async () => {
        if (!confirm("¿Eliminar esta cuenta y todas sus sesiones? Esta acción no se puede deshacer.")) return;
        try { await api(`/api/admin/usuarios/${b.dataset.eliminarUsuario}`, {method: "DELETE"}); mostrarToast("Cuenta eliminada."); cargarUsuarios(); }
        catch (error) { mostrarToast(error.message); }
    }));
}

// ============================================================
// AJUSTES Y PERSONALIZACIÓN
// ============================================================

function actualizarSalidasAjustes() {
    const pares = [
        ["pref-transparencia", "valor-transparencia", "%"],
        ["pref-desenfoque", "valor-desenfoque", " px"],
        ["pref-tamano-texto", "valor-texto", "%"],
        ["cfg-humanidad", "valor-humanidad", "%"],
        ["cfg-emocion", "valor-emocion", "%"],
        ["cfg-detalle", "valor-detalle", "%"],
        ["cfg-creatividad", "valor-creatividad", "%"],
        ["cfg-humor", "valor-humor", "%"]
    ];
    pares.forEach(([entrada, salida, sufijo]) => {
        const e = $(`#${entrada}`);
        const o = $(`#${salida}`);
        if (e && o) o.textContent = `${e.value}${sufijo}`;
    });

    const humanidad = Number($("#cfg-humanidad")?.value || 65);
    const emocion = Number($("#cfg-emocion")?.value || 45);
    const detalle = Number($("#cfg-detalle")?.value || 45);
    if ($("#vista-estilo-ia")) {
        const estilo = humanidad < 34 ? "robótico, técnico y preciso" : humanidad > 66 ? "muy humano, cálido y cercano" : "equilibrado, natural y cordial";
        const tono = emocion < 34 ? "con emoción mínima" : emocion > 66 ? "con emoción visible" : "con emoción moderada";
        const largo = detalle < 34 ? "respuestas breves" : detalle > 66 ? "respuestas detalladas" : "respuestas moderadas";
        $("#vista-estilo-ia").textContent = `Estilo ${estilo}, ${tono} y ${largo}. Zeta siempre debe ser honesta.`;
    }
}

["pref-transparencia","pref-desenfoque","pref-tamano-texto","cfg-humanidad","cfg-emocion","cfg-detalle","cfg-creatividad","cfg-humor"].forEach(id => {
    $(`#${id}`)?.addEventListener("input", actualizarSalidasAjustes);
});

function leerPreferenciasFormulario() {
    return {
        tema: $("#pref-tema").value,
        color_principal: $("#pref-color-principal").value,
        color_avatar: $("#pref-color-avatar").value,
        avatar_emoji: $("#pref-avatar-emoji").value || "🐱",
        transparencia: Number($("#pref-transparencia").value),
        desenfoque: Number($("#pref-desenfoque").value),
        tamano_texto: Number($("#pref-tamano-texto").value),
        modo_compacto: $("#pref-compacto").checked,
        animaciones: $("#pref-animaciones").checked,
        leer_respuestas: $("#pref-leer").checked
    };
}

function llenarPreferencias(preferencias = {}) {
    $("#pref-tema").value = preferencias.tema || "oscuro";
    $("#pref-color-principal").value = preferencias.color_principal || "#8067ff";
    $("#pref-color-avatar").value = preferencias.color_avatar || "#217fb8";
    $("#pref-avatar-emoji").value = preferencias.avatar_emoji || "🐱";
    $("#pref-transparencia").value = preferencias.transparencia ?? 82;
    $("#pref-desenfoque").value = preferencias.desenfoque ?? 14;
    $("#pref-tamano-texto").value = preferencias.tamano_texto ?? 100;
    $("#pref-compacto").checked = Boolean(preferencias.modo_compacto);
    $("#pref-animaciones").checked = preferencias.animaciones !== false;
    $("#pref-leer").checked = preferencias.leer_respuestas !== false;
    actualizarSalidasAjustes();
}

async function cargarConfiguracion() {
    actualizarCompatibilidadAutonomia();
    aplicarVistaAutonomia(Boolean(estado.autonomia.activo));
    llenarPreferencias(estado.usuario?.preferencias || {});
    try {
        const red = await api("/api/red");
        estado.red = red;
        $("#url-telefono").textContent = red.telefono;
    } catch (_) {
        $("#url-telefono").textContent = "No se pudo obtener la dirección.";
    }

    if (!estado.usuario || estado.usuario.rol !== "administrador") return;
    const datos = await api("/api/configuracion");
    const c = datos.configuracion;
    $("#cfg-nombre").value = c.asistente.nombre;
    $("#cfg-modelo").value = c.asistente.modelo_ollama;
    $("#cfg-humanidad").value = c.asistente.humanidad ?? 65;
    $("#cfg-emocion").value = c.asistente.emocion ?? 45;
    $("#cfg-detalle").value = c.asistente.detalle ?? 45;
    $("#cfg-creatividad").value = c.asistente.creatividad ?? 35;
    $("#cfg-humor").value = c.asistente.humor ?? 20;
    $("#cfg-personalidad-extra").value = c.asistente.personalidad_extra || "";
    $("#cfg-respuestas-directas").checked = c.asistente.respuestas_directas !== false;
    $("#cfg-camara").value = c.camara.indice;
    $("#cfg-fps").value = c.camara.fps;
    $("#cfg-analisis").value = c.camara.analizar_cada_fotogramas;
    $("#cfg-reconocimiento").value = c.rostros.umbral_reconocimiento;
    $("#cfg-alerta-cpu").value = c.alertas.cpu_porcentaje;
    $("#cfg-alerta-ram").value = c.alertas.ram_porcentaje;
    $("#cfg-registro").checked = c.web.permitir_registro_publico;
    $("#cfg-un-cuenta-dispositivo").checked = c.web.una_cuenta_por_dispositivo !== false;
    $("#cfg-remoto-fps").value = c.control_remoto?.fps ?? 6;
    $("#cfg-remoto-calidad").value = c.control_remoto?.calidad ?? 62;
    $("#cfg-remoto-duracion").value = c.control_remoto?.duracion_maxima_minutos ?? 30;
    actualizarSalidasAjustes();
}

$("#guardar-apariencia").addEventListener("click", async () => {
    try {
        const preferencias = leerPreferenciasFormulario();
        const datos = await api("/api/preferencias", {method: "PUT", body: JSON.stringify({cambios: preferencias})});
        estado.usuario = datos.usuario;
        aplicarPreferencias(datos.usuario.preferencias || preferencias);
        $("#leer-respuestas").checked = preferencias.leer_respuestas;
        mostrarToast("Apariencia guardada en tu cuenta.");
    } catch (error) { mostrarToast(error.message); }
});

$("#guardar-configuracion-admin").addEventListener("click", async () => {
    try {
        await api("/api/configuracion", {method: "PUT", body: JSON.stringify({cambios: {
            asistente: {
                nombre: $("#cfg-nombre").value, modelo_ollama: $("#cfg-modelo").value,
                humanidad: Number($("#cfg-humanidad").value), emocion: Number($("#cfg-emocion").value),
                detalle: Number($("#cfg-detalle").value), creatividad: Number($("#cfg-creatividad").value),
                humor: Number($("#cfg-humor").value), personalidad_extra: $("#cfg-personalidad-extra").value,
                respuestas_directas: $("#cfg-respuestas-directas").checked
            },
            camara: {indice: Number($("#cfg-camara").value), fps: Number($("#cfg-fps").value), analizar_cada_fotogramas: Number($("#cfg-analisis").value)},
            rostros: {umbral_reconocimiento: Number($("#cfg-reconocimiento").value)},
            alertas: {cpu_porcentaje: Number($("#cfg-alerta-cpu").value), ram_porcentaje: Number($("#cfg-alerta-ram").value)},
            web: {
                permitir_registro_publico: $("#cfg-registro").checked,
                una_cuenta_por_dispositivo: $("#cfg-un-cuenta-dispositivo").checked
            },
            control_remoto: {
                fps: Number($("#cfg-remoto-fps").value),
                calidad: Number($("#cfg-remoto-calidad").value),
                duracion_maxima_minutos: Number($("#cfg-remoto-duracion").value)
            }
        }})});
        mostrarToast("Ajustes guardados. Cámara y dispositivos se aplican al reiniciar Zeta.", 5000);
    } catch (error) { mostrarToast(error.message); }
});

$("#copiar-url-telefono").addEventListener("click", async () => {
    const texto = $("#url-telefono").textContent;
    try { await navigator.clipboard.writeText(texto); mostrarToast("Dirección copiada."); }
    catch (_) { prompt("Copia esta dirección:", texto); }
});

$("#form-cambiar-contrasena").addEventListener("submit", async evento => {
    evento.preventDefault();
    try {
        await api("/api/perfil/contrasena", {method: "PUT", body: JSON.stringify({actual: $("#clave-actual").value, nueva: $("#clave-nueva").value})});
        alert("Contraseña actualizada. Debes volver a iniciar sesión.");
        location.reload();
    } catch (error) { mostrarToast(error.message); }
});

$("#cerrar-otras-sesiones").addEventListener("click", async () => {
    try { await api("/api/perfil/cerrar-otras-sesiones", {method: "POST"}); mostrarToast("Se cerraron las demás sesiones."); }
    catch (error) { mostrarToast(error.message); }
});

$("#volver-registrar-rostro").addEventListener("click", () => {
    if (!confirm("¿Reemplazar tus fotografías faciales actuales?")) return;
    mostrarRegistroFacial({...estado.usuario, rostro_registrado: false});
});

$("#eliminar-mi-cuenta").addEventListener("click", async () => {
    const contrasena = prompt("Escribe tu contraseña para eliminar la cuenta permanentemente:");
    if (!contrasena) return;
    if (!confirm("Esta acción no se puede deshacer. ¿Eliminar la cuenta?")) return;
    try { await api("/api/perfil", {method: "DELETE", body: JSON.stringify({contrasena})}); location.reload(); }
    catch (error) { mostrarToast(error.message); }
});

// ============================================================
// NOTIFICACIONES Y PERFIL
// ============================================================

async function cargarNotificaciones() {
    if (!estado.usuario || estado.usuario.rol !== "administrador") {
        $("#contador-notificaciones").classList.add("oculto");
        return;
    }
    try {
        const datos = await api("/api/notificaciones");
        const noLeidas = datos.notificaciones.filter(n => !n.leida).length;
        $("#contador-notificaciones").textContent = noLeidas;
        $("#contador-notificaciones").classList.toggle("oculto", noLeidas === 0);
        $("#lista-notificaciones").innerHTML = datos.notificaciones.length
            ? datos.notificaciones.map(n => `<article class="item-lista"><div><strong>${escapar(n.titulo)}</strong><p>${escapar(n.mensaje)}</p><small>${escapar(n.fecha)}</small></div>${n.leida ? '<span class="chip">Leída</span>' : `<button class="boton-secundario pequeno" data-leer-notificacion="${n.id}">Marcar leída</button>`}</article>`).join("")
            : '<p class="texto-suave">No hay notificaciones.</p>';
        $$('[data-leer-notificacion]').forEach(b => b.addEventListener("click", async () => { await api(`/api/notificaciones/${b.dataset.leerNotificacion}/leida`, {method: "POST"}); cargarNotificaciones(); }));

        if (noLeidas && "Notification" in window && Notification.permission === "granted") {
            const ultima = datos.notificaciones.find(n => !n.leida);
            if (ultima && sessionStorage.getItem("ultimaNotificacion") !== String(ultima.id)) {
                new Notification(ultima.titulo, {body: ultima.mensaje, icon: "/icon.svg"});
                sessionStorage.setItem("ultimaNotificacion", ultima.id);
            }
        }
    } catch (_) {}
}

$("#marcar-notificaciones").addEventListener("click", async () => { await api("/api/notificaciones/leidas", {method: "POST"}); cargarNotificaciones(); });

$("#form-perfil").addEventListener("submit", async evento => {
    evento.preventDefault();
    const datos = await api("/api/perfil", {method: "PUT", body: JSON.stringify({nombre: $("#perfil-nuevo-nombre").value})});
    mostrarAplicacion(datos.usuario);
    mostrarToast("Perfil actualizado.");
});

$("#ir-ajustes-perfil").addEventListener("click", () => navegar("configuracion"));
$("#cerrar-sesion").addEventListener("click", async () => { await api("/api/logout", {method: "POST"}); location.reload(); });

// ============================================================
// MENÚ RESPONSIVO
// ============================================================

function abrirMenuPrincipalMovil() {
    $("#barra-lateral")?.classList.add("abierta");
    $("#fondo-menu-movil")?.classList.remove("oculto");
}

function cerrarMenuPrincipalMovil() {
    $("#barra-lateral")?.classList.remove("abierta");
    $("#fondo-menu-movil")?.classList.add("oculto");
}

$("#abrir-menu-movil")?.addEventListener("click", abrirMenuPrincipalMovil);
$("#cerrar-menu-movil")?.addEventListener("click", cerrarMenuPrincipalMovil);
$("#fondo-menu-movil")?.addEventListener("click", cerrarMenuPrincipalMovil);

// ============================================================
// CONTROL REMOTO DEL ESCRITORIO
// ============================================================

function formatearTiempo(segundos) {
    const total = Math.max(0, Number(segundos) || 0);
    const minutos = Math.floor(total / 60);
    const resto = total % 60;
    return `${String(minutos).padStart(2, "0")}:${String(resto).padStart(2, "0")}`;
}

function detenerVistaRemota() {
    const imagen = $("#remoto-stream");
    if (imagen) imagen.removeAttribute("src");
    if (estado.remoto.temporizador) {
        clearInterval(estado.remoto.temporizador);
        estado.remoto.temporizador = null;
    }
}

function iniciarCuentaRemota() {
    if (estado.remoto.temporizador) clearInterval(estado.remoto.temporizador);
    estado.remoto.temporizador = setInterval(() => {
        estado.remoto.segundos = Math.max(0, estado.remoto.segundos - 1);
        const tiempo = $("#remoto-tiempo");
        if (tiempo) tiempo.textContent = `${formatearTiempo(estado.remoto.segundos)} restantes`;
        if (estado.remoto.segundos <= 0) cargarControlRemoto();
    }, 1000);
}

function actualizarPanelRemoto(control) {
    estado.remoto.activo = Boolean(control?.activa);
    estado.remoto.soloLectura = Boolean(control?.solo_lectura);
    estado.remoto.segundos = Number(control?.segundos_restantes || 0);

    const disponible = Boolean(control?.disponible);
    const activo = estado.remoto.activo;
    $("#remoto-panel-activar")?.classList.toggle("oculto", activo);
    $("#remoto-panel-control")?.classList.toggle("oculto", !activo);
    $("#remoto-estado-chip").textContent = activo ? "Activo" : (disponible ? "Desactivado" : "No disponible");
    $("#remoto-estado-chip").classList.toggle("chip-inactivo", !activo);
    $("#remoto-estado-chip").style.background = activo ? "#24764e" : "";

    if (!disponible) {
        $("#remoto-error").textContent = "Faltan las dependencias mss y pyautogui. Ejecuta el instalador de esta versión.";
        $("#activar-remoto").disabled = true;
    } else {
        $("#activar-remoto").disabled = false;
    }

    if (!activo) {
        detenerVistaRemota();
        return;
    }

    $("#remoto-modo-texto").textContent = estado.remoto.soloLectura ? "Modo solo mirar" : "Control habilitado";
    $("#remoto-tiempo").textContent = `${formatearTiempo(estado.remoto.segundos)} restantes`;
    $("#remoto-controles")?.classList.toggle("oculto", estado.remoto.soloLectura);
    const stream = $("#remoto-stream");
    if (stream && !stream.getAttribute("src")) {
        $("#remoto-sin-senal")?.classList.remove("oculto");
        stream.src = `/api/remoto/stream?momento=${Date.now()}`;
    }
    iniciarCuentaRemota();
}

async function cargarControlRemoto() {
    if (!estado.usuario || estado.usuario.rol !== "administrador") return;
    try {
        const datos = await api("/api/remoto/estado");
        actualizarPanelRemoto(datos.control);
    } catch (error) {
        $("#remoto-error").textContent = error.message;
    }
}

$("#form-activar-remoto")?.addEventListener("submit", async evento => {
    evento.preventDefault();
    $("#remoto-error").textContent = "Activando conexión…";
    try {
        const datos = await api("/api/remoto/activar", {
            method: "POST",
            body: JSON.stringify({
                contrasena: $("#remoto-contrasena").value,
                minutos: Number($("#remoto-duracion").value),
                solo_lectura: $("#remoto-solo-lectura").checked
            })
        });
        $("#remoto-contrasena").value = "";
        $("#remoto-error").textContent = "";
        actualizarPanelRemoto(datos.control);
        mostrarToast("Control remoto activado. La sesión expirará automáticamente.", 4500);
    } catch (error) {
        $("#remoto-error").textContent = error.message;
    }
});

$("#remoto-desactivar")?.addEventListener("click", async () => {
    if (!confirm("¿Terminar la conexión de control remoto?")) return;
    try {
        await api("/api/remoto/desactivar", {method: "POST"});
        actualizarPanelRemoto({disponible: true, activa: false, solo_lectura: true, segundos_restantes: 0});
        mostrarToast("Control remoto desactivado.");
    } catch (error) { mostrarToast(error.message); }
});

$("#remoto-stream")?.addEventListener("load", () => $("#remoto-sin-senal")?.classList.add("oculto"));
$("#remoto-stream")?.addEventListener("error", () => $("#remoto-sin-senal")?.classList.remove("oculto"));

async function enviarPuntero(accion, x, y, extras = {}) {
    if (!estado.remoto.activo || estado.remoto.soloLectura) return;
    try {
        await api("/api/remoto/puntero", {
            method: "POST",
            body: JSON.stringify({accion, x, y, boton: estado.remoto.boton, desplazamiento: 0, ...extras})
        });
    } catch (error) {
        mostrarToast(error.message);
        cargarControlRemoto();
    }
}

function coordenadasRemotas(evento) {
    const imagen = $("#remoto-stream");
    const rect = imagen.getBoundingClientRect();
    return {
        x: Math.max(0, Math.min(1, (evento.clientX - rect.left) / Math.max(1, rect.width))),
        y: Math.max(0, Math.min(1, (evento.clientY - rect.top) / Math.max(1, rect.height)))
    };
}

const pantallaRemota = $("#remoto-pantalla");
if (pantallaRemota) {
    pantallaRemota.addEventListener("contextmenu", evento => evento.preventDefault());
    pantallaRemota.addEventListener("pointerdown", evento => {
        if (!estado.remoto.activo || estado.remoto.soloLectura) return;
        pantallaRemota.setPointerCapture?.(evento.pointerId);
        estado.remoto.arrastrando = true;
        estado.remoto.movido = false;
        estado.remoto.inicioX = evento.clientX;
        estado.remoto.inicioY = evento.clientY;
    });
    pantallaRemota.addEventListener("pointermove", evento => {
        if (!estado.remoto.arrastrando || estado.remoto.soloLectura) return;
        const distancia = Math.hypot(evento.clientX - estado.remoto.inicioX, evento.clientY - estado.remoto.inicioY);
        if (distancia > 7) estado.remoto.movido = true;
        const ahora = performance.now();
        if (ahora - estado.remoto.ultimoMovimiento < 45) return;
        estado.remoto.ultimoMovimiento = ahora;
        const punto = coordenadasRemotas(evento);
        enviarPuntero("mover", punto.x, punto.y);
    });
    pantallaRemota.addEventListener("pointerup", evento => {
        if (!estado.remoto.arrastrando || estado.remoto.soloLectura) return;
        estado.remoto.arrastrando = false;
        const punto = coordenadasRemotas(evento);
        if (!estado.remoto.movido) {
            const accion = estado.remoto.dobleClic ? "doble_clic" : "clic";
            estado.remoto.dobleClic = false;
            $("#remoto-doble-clic")?.classList.remove("remoto-boton-activo");
            enviarPuntero(accion, punto.x, punto.y);
        }
    });
    pantallaRemota.addEventListener("wheel", evento => {
        if (estado.remoto.soloLectura) return;
        evento.preventDefault();
        const punto = coordenadasRemotas(evento);
        enviarPuntero("scroll", punto.x, punto.y, {desplazamiento: evento.deltaY < 0 ? 3 : -3});
    }, {passive: false});
}

$$('[data-remoto-boton]').forEach(boton => boton.addEventListener("click", () => {
    estado.remoto.boton = boton.dataset.remotoBoton;
    $$('[data-remoto-boton]').forEach(item => item.classList.toggle("remoto-boton-activo", item === boton));
}));

$("#remoto-doble-clic")?.addEventListener("click", () => {
    estado.remoto.dobleClic = !estado.remoto.dobleClic;
    $("#remoto-doble-clic").classList.toggle("remoto-boton-activo", estado.remoto.dobleClic);
});

$("#remoto-scroll-arriba")?.addEventListener("click", () => enviarPuntero("scroll", .5, .5, {desplazamiento: 5}));
$("#remoto-scroll-abajo")?.addEventListener("click", () => enviarPuntero("scroll", .5, .5, {desplazamiento: -5}));

async function enviarTeclado(datos) {
    if (!estado.remoto.activo || estado.remoto.soloLectura) return;
    try {
        await api("/api/remoto/teclado", {method: "POST", body: JSON.stringify(datos)});
    } catch (error) {
        mostrarToast(error.message);
        cargarControlRemoto();
    }
}

$("#form-remoto-texto")?.addEventListener("submit", evento => {
    evento.preventDefault();
    const texto = $("#remoto-texto").value;
    if (!texto.trim()) return;
    enviarTeclado({accion: "texto", texto});
    $("#remoto-texto").value = "";
});

$$('[data-remoto-tecla]').forEach(boton => boton.addEventListener("click", () => enviarTeclado({accion: "tecla", tecla: boton.dataset.remotoTecla})));
$$('[data-remoto-atajo]').forEach(boton => boton.addEventListener("click", () => enviarTeclado({accion: "atajo", teclas: boton.dataset.remotoAtajo.split(",")})));

$("#remoto-pantalla-completa")?.addEventListener("click", async () => {
    const elemento = $("#remoto-pantalla");
    try {
        if (!document.fullscreenElement) await elemento.requestFullscreen();
        else await document.exitFullscreen();
    } catch (_) { mostrarToast("El navegador no permitió la pantalla completa."); }
});

// ============================================================
// PWA
// ============================================================

window.addEventListener("beforeinstallprompt", evento => {
    evento.preventDefault();
    estado.instalacionPWA = evento;
    $("#boton-instalar").classList.remove("oculto");
});
$("#boton-instalar").addEventListener("click", async () => {
    if (!estado.instalacionPWA) return;
    estado.instalacionPWA.prompt();
    await estado.instalacionPWA.userChoice;
    estado.instalacionPWA = null;
    $("#boton-instalar").classList.add("oculto");
});
if ("serviceWorker" in navigator) navigator.serviceWorker.register("/sw.js").catch(() => {});

// ============================================================
// INICIO
// ============================================================

(async function iniciar() {
    try {
        const publica = await api("/api/configuracion-publica");
        $("#subtitulo-acceso").textContent = `${publica.nombre_asistente} · Asistente personal local`;
        const registroPermitido = (!publica.hay_usuarios || publica.permitir_registro)
            && (!publica.una_cuenta_por_dispositivo || publica.dispositivo_puede_registrar);
        $("#tab-registro").classList.toggle("oculto", !registroPermitido);
        const aviso = $("#aviso-dispositivo-registro");
        if (aviso) {
            aviso.textContent = publica.una_cuenta_por_dispositivo && !publica.dispositivo_puede_registrar
                ? "Este navegador ya fue usado para crear una cuenta. Inicia sesión con esa cuenta."
                : "Se permite una cuenta creada por dispositivo cuando esta protección está activada.";
        }
        const sesion = await api("/api/sesion");
        if (sesion.autenticado) mostrarAplicacion(sesion.usuario);
        else mostrarAcceso();
    } catch (_) { mostrarAcceso(); }
})();
