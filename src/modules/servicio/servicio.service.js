import mongoose from "mongoose";
import ServicioRepository from "./servicio.repository.js";
import SolicitudRepository from "../solicitud/solicitud.repository.js";
import ConductorRepository from "../conductor/conductor.repository.js";
import ClienteRepository from "../cliente/cliente.repository.js";
import SeguimientoService from "../seguimiento/seguimiento.service.js";
import AppError from "../../utils/AppError.js";
import { subirACloudinary, eliminarDeCloudinary } from "../../utils/cloudinary.util.js";
import { ROLES } from "../../constants/permiso.js";
import { notificacionEventBus, NOTIFICACION_EVENTOS } from "../notificacion/notificacion.events.js";

const ANGULOS_ORDEN = [
    "FRONTAL",
    "TRASERA",
    "LATERAL_IZQUIERDA",
    "LATERAL_DERECHA"
];

const ETIQUETAS_ANGULO = {
    FRONTAL: "Frontal",
    TRASERA: "Trasera",
    LATERAL_IZQUIERDA: "Lateral izquierda",
    LATERAL_DERECHA: "Lateral derecha",
    OTRO: "Evidencia"
};

const normalizarAngulo = (valor, indice = -1) => {
    const raw = String(valor || "").trim().toUpperCase().replace(/[\s-]+/g, "_");
    if (["FRONTAL", "FRONT", "DELANTERA", "FRENTE"].includes(raw)) return "FRONTAL";
    if (["TRASERA", "BACK", "POSTERIOR", "ATRAS"].includes(raw)) return "TRASERA";
    if (["LATERAL_IZQUIERDA", "LATERAL_IZQUIERDO", "LEFT", "IZQUIERDA", "IZQUIERDO"].includes(raw)) {
        return "LATERAL_IZQUIERDA";
    }
    if (["LATERAL_DERECHA", "LATERAL_DERECHO", "RIGHT", "DERECHA", "DERECHO"].includes(raw)) {
        return "LATERAL_DERECHA";
    }
    if (indice >= 0 && indice < ANGULOS_ORDEN.length) {
        return ANGULOS_ORDEN[indice];
    }
    return "OTRO";
};

const normalizarTipoFoto = (tipo) => {
    const raw = String(tipo || "").trim().toUpperCase();
    if (raw === "INICIAL" || raw === "INICIO") return "INICIAL";
    if (raw === "ENTREGA" || raw === "FINAL" || raw === "FINALIZACION") return "ENTREGA";
    return "GENERAL";
};

const parsearListaOpcional = (valor) => {
    if (!valor) return [];
    if (Array.isArray(valor)) return valor;
    if (typeof valor === "string") {
        const trimmed = valor.trim();
        if (!trimmed) return [];
        try {
            const parsed = JSON.parse(trimmed);
            return Array.isArray(parsed) ? parsed : [trimmed];
        } catch {
            return trimmed.split(",").map((s) => s.trim()).filter(Boolean);
        }
    }
    return [];
};

const construirEvidenciasServicio = (servicio, solicitud = null) => {
    const sol = solicitud || servicio?.solicitud || null;
    const estadoSolicitud = sol?.estado || null;
    const estadoServicio = servicio?.estado || null;

    if (!servicio) {
        return {
            servicioId: null,
            solicitudId: sol?._id?.toString?.() || null,
            estadoSolicitud,
            estadoServicio,
            fotosInicio: [],
            fotosEntrega: []
        };
    }

    const imagenesMeta = Array.isArray(servicio.imagenes) ? servicio.imagenes : [];
    const metaPorUrl = new Map();
    for (const img of imagenesMeta) {
        if (img && img.url) {
            metaPorUrl.set(String(img.url).trim(), img);
        }
    }

    const construirLista = (urlsArray, tipoEtapa, fechaFallback) => {
        const urls = [];
        const vistas = new Set();

        for (const u of urlsArray || []) {
            const limpio = String(u || "").trim();
            if (limpio && !vistas.has(limpio)) {
                vistas.add(limpio);
                urls.push(limpio);
            }
        }

        for (const img of imagenesMeta) {
            if (
                img?.url &&
                normalizarTipoFoto(img.tipo) === tipoEtapa &&
                !vistas.has(String(img.url).trim())
            ) {
                const limpio = String(img.url).trim();
                vistas.add(limpio);
                urls.push(limpio);
            }
        }

        return urls.map((url, idx) => {
            const meta = metaPorUrl.get(url);
            const angulo =
                meta?.angulo && meta.angulo !== "OTRO"
                    ? normalizarAngulo(meta.angulo, idx)
                    : normalizarAngulo(null, idx);
            const fechaHora =
                meta?.tomadaEn ||
                meta?.createdAt ||
                fechaFallback ||
                servicio.updatedAt ||
                servicio.createdAt ||
                null;

            return {
                id: meta?._id?.toString?.() || `${tipoEtapa.toLowerCase()}_${idx}`,
                url,
                tipo: tipoEtapa,
                angulo,
                etiqueta: ETIQUETAS_ANGULO[angulo] || "Evidencia",
                fechaHora
            };
        });
    };

    let fotosInicio = construirLista(
        servicio.fotosIniciales,
        "INICIAL",
        servicio.fechaInicio || servicio.createdAt
    );

    const fotosEntrega = construirLista(
        servicio.fotosEntrega,
        "ENTREGA",
        servicio.fechaFin || servicio.updatedAt
    );

    // Respaldo para servicios antiguos donde solo se llenó `imagenes` sin distinguir etapa
    if (fotosInicio.length === 0 && fotosEntrega.length === 0 && imagenesMeta.length > 0) {
        const generales = imagenesMeta.filter((img) => img && img.url);
        fotosInicio = generales.slice(0, 4).map((img, idx) => {
            const angulo =
                img.angulo && img.angulo !== "OTRO"
                    ? normalizarAngulo(img.angulo, idx)
                    : normalizarAngulo(null, idx);
            return {
                id: img._id?.toString?.() || `inicial_${idx}`,
                url: String(img.url).trim(),
                tipo: "INICIAL",
                angulo,
                etiqueta: ETIQUETAS_ANGULO[angulo] || "Evidencia",
                fechaHora: img.tomadaEn || img.createdAt || servicio.fechaInicio || servicio.createdAt || null
            };
        });
    }

    return {
        servicioId: servicio._id?.toString?.() || null,
        solicitudId: sol?._id?.toString?.() || servicio.solicitud?._id?.toString?.() || servicio.solicitud?.toString?.() || null,
        estadoSolicitud,
        estadoServicio,
        fotosInicio,
        fotosEntrega
    };
};

const verificarPermisosLecturaSolicitud = async (solicitud, usuario) => {
    if (!usuario) {
        throw new AppError("Autenticación requerida.", 401);
    }

    const rol = (usuario.rol?.nombre || usuario.rol || "").toString().toUpperCase();

    if (
        rol === ROLES.SUPERADMIN ||
        rol === ROLES.ADMIN ||
        rol === "SUPERADMINISTRADOR" ||
        rol === "ADMINISTRADOR" ||
        rol === "ADMIN"
    ) {
        return;
    }

    const usuarioIdStr = String(usuario.id || usuario._id || "");
    const usuarioCorreo = (usuario.correo || "").toString().trim().toLowerCase();

    if (rol === ROLES.CONDUCTOR || rol === "CONDUCTOR" || rol === "CONDUCTORES") {
        const conductorUsuarioId =
            solicitud.conductorAsignado?.usuario?._id?.toString() ||
            solicitud.conductorAsignado?.usuario?.toString();

        if (conductorUsuarioId && conductorUsuarioId === usuarioIdStr) {
            return;
        }

        const conductorDelUsuario = await ConductorRepository.obtenerPorUsuario(usuarioIdStr);
        if (
            conductorDelUsuario &&
            String(solicitud.conductorAsignado?._id || solicitud.conductorAsignado) ===
                String(conductorDelUsuario._id)
        ) {
            return;
        }

        throw new AppError("No tienes permiso para consultar este servicio.", 403);
    }

    if (rol === ROLES.CLIENTE || rol === "CLIENTE" || rol === "CLIENTES") {
        const clienteUsuarioId =
            solicitud.cliente?.usuario?._id?.toString() ||
            solicitud.cliente?.usuario?.toString();

        if (clienteUsuarioId && clienteUsuarioId === usuarioIdStr) {
            return;
        }

        const clienteDelUsuario = await ClienteRepository.obtenerPorUsuario(usuarioIdStr);
        if (
            clienteDelUsuario &&
            String(solicitud.cliente?._id || solicitud.cliente) === String(clienteDelUsuario._id)
        ) {
            return;
        }

        const correoSolicitud = (solicitud.correoCliente || "").toString().trim().toLowerCase();
        if (usuarioCorreo && correoSolicitud && correoSolicitud === usuarioCorreo) {
            return;
        }

        throw new AppError("No tienes permiso para ver las evidencias de este servicio.", 403);
    }

    throw new AppError("No tienes permiso para consultar este servicio.", 403);
};

const verificarPermisosGestionServicio = async (servicio, usuario) => {
    if (!usuario) {
        return;
    }

    const rol = (usuario.rol || "").toUpperCase();

    // 1. Administrador siempre tiene acceso total
    if (rol === ROLES.SUPERADMIN || rol === ROLES.ADMIN || rol === "SUPERADMINISTRADOR" || rol === "ADMINISTRADOR" || rol === "ADMIN") {
        return;
    }

    const usuarioIdStr = String(usuario.id || usuario._id);

    // 2. Conductor asignado al servicio
    if (rol === ROLES.CONDUCTOR || rol === "CONDUCTOR") {
        const conductorUsuarioId =
            servicio.conductor?.usuario?._id?.toString() ||
            servicio.conductor?.usuario?.toString();

        if (conductorUsuarioId) {
            if (conductorUsuarioId === usuarioIdStr) {
                return;
            }
            throw new AppError("No tiene permisos para modificar este servicio.", 403);
        }

        const conductorDelUsuario = await ConductorRepository.obtenerPorUsuario(usuarioIdStr);
        if (
            conductorDelUsuario &&
            String(servicio.conductor?._id || servicio.conductor) === String(conductorDelUsuario._id)
        ) {
            return;
        }

        throw new AppError("No tiene permisos para modificar este servicio.", 403);
    }

    // 3. Cliente asociado a la solicitud del servicio
    if (rol === ROLES.CLIENTE || rol === "CLIENTE") {
        const clienteUsuarioId =
            servicio.solicitud?.cliente?.usuario?._id?.toString() ||
            servicio.solicitud?.cliente?.usuario?.toString();

        if (clienteUsuarioId) {
            if (clienteUsuarioId === usuarioIdStr) {
                return;
            }
            throw new AppError("No tiene permisos para modificar este servicio.", 403);
        }

        const clienteDelUsuario = await ClienteRepository.obtenerPorUsuario(usuarioIdStr);
        if (
            clienteDelUsuario &&
            String(servicio.solicitud?.cliente?._id || servicio.solicitud?.cliente) === String(clienteDelUsuario._id)
        ) {
            return;
        }

        throw new AppError("No tiene permisos para modificar este servicio.", 403);
    }

    throw new AppError("No tiene permisos para realizar esta acción.", 403);
};

class ServicioService {

    // ======================================================
    // INICIAR SERVICIO
    // Se llama automaticamente desde SolicitudService.asignarConductor()
    // ======================================================

    async iniciar(solicitudId, conductorId) {

        if (!mongoose.Types.ObjectId.isValid(solicitudId)) {
            throw new AppError(
                "El id de la solicitud no es valido.",
                400
            );
        }

        if (!mongoose.Types.ObjectId.isValid(conductorId)) {
            throw new AppError(
                "El id del conductor no es valido.",
                400
            );
        }

        const servicioExistente =
            await ServicioRepository.obtenerPorSolicitud(
                solicitudId
            );

        if (servicioExistente) {
            throw new AppError(
                "Ya existe un servicio para esta solicitud.",
                409
            );
        }

        const conductor =
            await ConductorRepository.obtenerPorId(
                conductorId
            );

        if (!conductor) {
            throw new AppError(
                "El conductor no existe.",
                404
            );
        }

        const servicio = await ServicioRepository.crear({
            solicitud: solicitudId,
            conductor: conductorId,
            estado: "ACTIVO",
            fechaInicio: new Date()
        });

        // ======================================================
        // INICIAR SEGUIMIENTO AUTOMATICAMENTE
        // ======================================================
        await SeguimientoService.iniciar(
            servicio._id.toString(),
            conductorId
        );

        // ======================================================
        // NOTIFICAR ASIGNACIÓN A CONDUCTOR Y CLIENTE
        // ======================================================
        SolicitudRepository.obtenerPorId(solicitudId)
            .then((solicitud) => {
                notificacionEventBus.emit(NOTIFICACION_EVENTOS.SERVICIO_ASIGNADO, {
                    servicio,
                    solicitud
                });
            })
            .catch((e) => {
                console.error("Error al emitir evento SERVICIO_ASIGNADO:", e.message);
            });

        return servicio;

    }

    // ======================================================
    // OBTENER TODOS
    // ======================================================

    async obtenerTodos() {
        return await ServicioRepository.obtenerTodos();
    }

    // ======================================================
    // OBTENER POR ID
    // ======================================================

    async obtenerPorId(id) {

        if (!mongoose.Types.ObjectId.isValid(id)) {
            throw new AppError(
                "El id del servicio no es valido.",
                400
            );
        }

        const servicio =
            await ServicioRepository.obtenerPorId(id);

        if (!servicio) {
            throw new AppError(
                "Servicio no encontrado.",
                404
            );
        }

        return servicio;

    }

    // ======================================================
    // OBTENER POR SOLICITUD
    // ======================================================

    async obtenerPorSolicitud(solicitudId) {

        if (!mongoose.Types.ObjectId.isValid(solicitudId)) {
            throw new AppError(
                "El id de la solicitud no es valido.",
                400
            );
        }

        return await ServicioRepository.obtenerPorSolicitud(
            solicitudId
        );

    }

    // ======================================================
    // FINALIZAR SERVICIO
    // Se llama automaticamente desde SolicitudService.completar()
    // ======================================================

    async finalizar(solicitudId) {

        if (!mongoose.Types.ObjectId.isValid(solicitudId)) {
            throw new AppError(
                "El id de la solicitud no es valido.",
                400
            );
        }

        const servicio =
            await ServicioRepository.finalizarPorSolicitud(
                solicitudId
            );

        // ======================================================
        // FINALIZAR SEGUIMIENTO ASOCIADO
        // ======================================================
        if (servicio) {
            await SeguimientoService.finalizar(
                servicio._id.toString()
            );

            // ======================================================
            // NOTIFICAR SERVICIO COMPLETADO (Cliente y Administrador)
            // ======================================================
            SolicitudRepository.obtenerPorId(solicitudId)
                .then((solicitud) => {
                    notificacionEventBus.emit(NOTIFICACION_EVENTOS.SERVICIO_COMPLETADO, {
                        servicio,
                        solicitud
                    });
                })
                .catch((e) => {
                    console.error("Error al emitir evento SERVICIO_COMPLETADO:", e.message);
                });
        }

        return servicio;

    }

    // ======================================================
    // CANCELAR SERVICIO
    // Se llama automaticamente desde SolicitudService.cancelar()
    // ======================================================

    async cancelar(solicitudId) {

        if (!mongoose.Types.ObjectId.isValid(solicitudId)) {
            throw new AppError(
                "El id de la solicitud no es valido.",
                400
            );
        }

        const servicio =
            await ServicioRepository.cancelarPorSolicitud(
                solicitudId
            );

        // ======================================================
        // CANCELAR SEGUIMIENTO ASOCIADO
        // ======================================================
        if (servicio) {
            await SeguimientoService.cancelar(
                servicio._id.toString()
            );
        }

        return servicio;

    }

    // ======================================================
    // OBTENER SERVICIOS ACTIVOS POR CONDUCTOR
    // ======================================================

    async obtenerActivosPorConductor(conductorId) {

        if (!mongoose.Types.ObjectId.isValid(conductorId)) {
            throw new AppError(
                "El id del conductor no es valido.",
                400
            );
        }

        return await ServicioRepository.obtenerPorConductor(
            conductorId
        );

    }

    // ======================================================
    // SUBIR IMÁGENES AL SERVICIO (Cloudinary multipart/form-data)
    // ======================================================

    async subirImagenes(servicioId, archivos, usuario = null, metadata = {}) {
        if (!mongoose.Types.ObjectId.isValid(servicioId)) {
            throw new AppError(
                "El id del servicio no es valido.",
                400
            );
        }

        if (!archivos || archivos.length === 0) {
            throw new AppError(
                "Debe proporcionar al menos una imagen para subir.",
                400
            );
        }

        const servicio = await ServicioRepository.obtenerPorId(servicioId);

        if (!servicio) {
            throw new AppError("Servicio no encontrado.", 404);
        }

        await verificarPermisosGestionServicio(servicio, usuario);

        if (["FINALIZADO", "CANCELADO"].includes(servicio.estado)) {
            throw new AppError(
                "No se pueden añadir evidencias a un servicio finalizado o cancelado.",
                400
            );
        }

        const MAX_IMAGENES = 10;
        const totalActual = servicio.imagenes?.length || 0;
        if (totalActual + archivos.length > MAX_IMAGENES) {
            throw new AppError(
                `Límite excedido: el servicio ya tiene ${totalActual} imagen(es) y el máximo total permitido es ${MAX_IMAGENES}.`,
                400
            );
        }

        const tipoNorm = normalizarTipoFoto(metadata?.tipo);
        const tipoRepo =
            tipoNorm === "INICIAL"
                ? "inicial"
                : tipoNorm === "ENTREGA"
                ? "entrega"
                : null;
        const angulos = parsearListaOpcional(metadata?.angulos);
        const fechasCaptura = parsearListaOpcional(metadata?.fechasCaptura);

        const nuevasImagenes = [];
        try {
            for (let idx = 0; idx < archivos.length; idx += 1) {
                const archivo = archivos[idx];
                const subida = await subirACloudinary(
                    archivo.buffer,
                    "mi_conductor/servicios"
                );

                const fechaRaw = fechasCaptura[idx];
                const fechaParsed = fechaRaw ? new Date(fechaRaw) : new Date();
                const tomadaEn = Number.isNaN(fechaParsed.getTime()) ? new Date() : fechaParsed;

                nuevasImagenes.push({
                    url: subida.url,
                    public_id: subida.public_id,
                    formato: subida.formato || archivo.mimetype.split("/")[1],
                    tipo: tipoNorm,
                    angulo: normalizarAngulo(angulos[idx], idx),
                    tomadaEn
                });
            }
        } catch (error) {
            for (const img of nuevasImagenes) {
                await eliminarDeCloudinary(img.public_id).catch(() => {});
            }
            throw error;
        }

        const servicioActualizado = await ServicioRepository.agregarImagenes(
            servicioId,
            {
                imagenes: nuevasImagenes,
                tipo: tipoRepo
            }
        );

        return servicioActualizado;
    }

    // ======================================================
    // AGREGAR IMAGENES AL SERVICIO (Compatibilidad con URLs / develop)
    // ======================================================

    async agregarImagenes(id, { imagenes = [], tipo = null, angulos = [], fechasCaptura = [] }) {

        if (!mongoose.Types.ObjectId.isValid(id)) {
            throw new AppError(
                "El id del servicio no es valido.",
                400
            );
        }

        const servicio = await ServicioRepository.obtenerPorId(id);

        if (!servicio) {
            throw new AppError(
                "Servicio no encontrado.",
                404
            );
        }

        const urlsValidas = Array.isArray(imagenes)
            ? imagenes.filter((img) => typeof img === "string" && img.trim().length > 0)
            : (typeof imagenes === "string" && imagenes.trim().length > 0 ? [imagenes.trim()] : []);

        const tipoNorm = normalizarTipoFoto(tipo);
        const tipoRepo =
            tipoNorm === "INICIAL"
                ? "inicial"
                : tipoNorm === "ENTREGA"
                ? "entrega"
                : null;
        const angulosLista = parsearListaOpcional(angulos);
        const fechasLista = parsearListaOpcional(fechasCaptura);

        const imagenesFormateadas = urlsValidas.map((urlStr, idx) => {
            const fechaRaw = fechasLista[idx];
            const fechaParsed = fechaRaw ? new Date(fechaRaw) : new Date();
            const tomadaEn = Number.isNaN(fechaParsed.getTime()) ? new Date() : fechaParsed;
            return {
                url: urlStr,
                public_id: `url_externa_${Date.now()}_${Math.random().toString(36).substring(2, 8)}`,
                formato: urlStr.split(".").pop()?.toLowerCase() || "jpg",
                tipo: tipoNorm,
                angulo: normalizarAngulo(angulosLista[idx], idx),
                tomadaEn
            };
        });

        const servicioActualizado = await ServicioRepository.agregarImagenes(id, {
            imagenes: imagenesFormateadas,
            tipo: tipoRepo
        });

        return servicioActualizado;

    }

    // ======================================================
    // OBTENER IMÁGENES DEL SERVICIO
    // ======================================================

    async obtenerImagenes(servicioId, usuario = null) {
        if (!mongoose.Types.ObjectId.isValid(servicioId)) {
            throw new AppError(
                "El id del servicio no es valido.",
                400
            );
        }

        const servicio = await ServicioRepository.obtenerPorId(servicioId);

        if (!servicio) {
            throw new AppError("Servicio no encontrado.", 404);
        }

        if (usuario) {
            await verificarPermisosGestionServicio(servicio, usuario);
        }

        return servicio.imagenes || [];
    }

    // ======================================================
    // OBTENER EVIDENCIAS ESTRUCTURADAS (INICIO / ENTREGA) POR SOLICITUD
    // Valida estrictamente que la solicitud pertenezca al usuario autenticado
    // ======================================================

    async obtenerEvidenciasPorSolicitud(solicitudId, usuario) {
        if (!mongoose.Types.ObjectId.isValid(solicitudId)) {
            throw new AppError("El id de la solicitud no es válido.", 400);
        }

        const solicitud = await SolicitudRepository.obtenerPorId(solicitudId);

        if (!solicitud) {
            throw new AppError("Solicitud no encontrada.", 404);
        }

        await verificarPermisosLecturaSolicitud(solicitud, usuario);

        const servicio = await ServicioRepository.obtenerPorSolicitud(solicitudId);

        return construirEvidenciasServicio(servicio, solicitud);
    }

    // ======================================================
    // ELIMINAR IMAGEN DEL SERVICIO (Cloudinary + MongoDB)
    // ======================================================

    async eliminarImagen(servicioId, imagenId, usuario = null) {
        if (!mongoose.Types.ObjectId.isValid(servicioId)) {
            throw new AppError(
                "El id del servicio no es valido.",
                400
            );
        }

        if (!mongoose.Types.ObjectId.isValid(imagenId)) {
            throw new AppError(
                "El id de la imagen no es valido.",
                400
            );
        }

        const servicio = await ServicioRepository.obtenerPorId(servicioId);

        if (!servicio) {
            throw new AppError("Servicio no encontrado.", 404);
        }

        await verificarPermisosGestionServicio(servicio, usuario);

        // No permitir borrar evidencias de servicios finalizados o cancelados salvo por administrador
        const esAdmin = usuario && [ROLES.SUPERADMIN, ROLES.ADMIN, "SUPERADMINISTRADOR", "ADMINISTRADOR", "ADMIN"].includes((usuario.rol || "").toUpperCase());
        if (["FINALIZADO", "CANCELADO"].includes(servicio.estado) && !esAdmin) {
            throw new AppError(
                "No se pueden eliminar evidencias de un servicio finalizado o cancelado.",
                400
            );
        }

        const imagen = (servicio.imagenes || []).find(
            img => img._id.toString() === imagenId.toString()
        );

        if (!imagen) {
            throw new AppError(
                "La imagen no existe o no pertenece a este servicio.",
                404
            );
        }

        // Obtener el public_id EXCLUSIVAMENTE desde la base de datos verificada
        const publicId = imagen.public_id;

        // Eliminar de Cloudinary antes de retirar la referencia en la base de datos si no es externa
        if (publicId && !publicId.startsWith("url_externa_")) {
            try {
                await eliminarDeCloudinary(publicId);
            } catch (error) {
                throw new AppError(
                    `Error al eliminar la imagen de Cloudinary: ${error.message || "Fallo remoto"}. La referencia en la base de datos se mantuvo intacta.`,
                    502
                );
            }
        }

        // Retirar la referencia de MongoDB solo tras eliminación exitosa en Cloudinary
        const servicioActualizado = await ServicioRepository.eliminarImagen(
            servicioId,
            imagenId
        );

        return {
            servicio: servicioActualizado,
            imagenEliminada: {
                _id: imagen._id,
                public_id: imagen.public_id,
                url: imagen.url
            }
        };
    }

    // ======================================================
    // NOTIFICAR CONDUCTOR EN CAMINO
    // ======================================================
    async notificarEnCamino(servicioId, usuario = null) {
        if (!mongoose.Types.ObjectId.isValid(servicioId)) {
            throw new AppError("El id del servicio no es válido.", 400);
        }

        const servicio = await ServicioRepository.obtenerPorId(servicioId);
        if (!servicio) {
            throw new AppError("Servicio no encontrado.", 404);
        }

        if (usuario) {
            await verificarPermisosGestionServicio(servicio, usuario);
        }

        notificacionEventBus.emit(NOTIFICACION_EVENTOS.CONDUCTOR_EN_CAMINO, {
            servicio,
            solicitud: servicio.solicitud
        });

        return {
            mensaje: "Notificación enviada al cliente: conductor en camino.",
            servicioId: servicio._id
        };
    }

}

export default new ServicioService();
