import React from 'react';
import { createPortal } from 'react-dom';
import PrimaryButton from './PrimaryButton';

// Bouton « Valider la sélection » des écrans de choix des animés. Sur
// téléphone, il devient une barre fixée en bas de l'écran pour rester
// accessible sous la longue grille d'affiches. Elle est rendue dans <body> :
// le panneau de jeu (transform, backdrop-filter) empêcherait sinon le
// position: fixed de se caler sur l'écran.
export default function SelectionActions({ count, disabled, onClick }) {
  const summary = `${count} animé${count > 1 ? 's' : ''} sélectionné${count > 1 ? 's' : ''}`;
  return (
    <>
      <div className="anime-select-inline">
        <PrimaryButton title="Valider la sélection" disabled={disabled} onClick={onClick} style={{ marginTop: 16 }} />
      </div>
      {createPortal(
        <div className="anime-select-bar">
          <span className="anime-select-bar-count">{summary}</span>
          <button type="button" className="anime-select-bar-btn" disabled={disabled} onClick={onClick}>
            Valider
          </button>
        </div>,
        document.body
      )}
    </>
  );
}
