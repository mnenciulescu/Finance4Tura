import client from "./client";

export const listYearlyLog   = ()         => client.get("/yearly-log").then(r => r.data);
export const createYearlyLog = (body)     => client.post("/yearly-log", body).then(r => r.data);
export const updateYearlyLog = (id, body) => client.put(`/yearly-log/${id}`, body).then(r => r.data);
export const deleteYearlyLog = (id)       => client.delete(`/yearly-log/${id}`).then(r => r.data);
