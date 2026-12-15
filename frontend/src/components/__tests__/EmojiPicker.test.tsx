import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import '../../i18n';
import { pinLocale } from '../../test/i18n';
import { EmojiPicker } from '../EmojiPicker';

pinLocale();

function setup(value: string | null = null) {
  const onChange = vi.fn();
  render(<EmojiPicker value={value} onChange={onChange} ariaLabel="Emoji de Maison" />);
  return { onChange, user: userEvent.setup() };
}

describe('EmojiPicker', () => {
  it('shows the current emoji on its button', () => {
    setup('🏠');
    expect(screen.getByRole('button', { name: 'Emoji de Maison' })).toHaveTextContent('🏠');
  });

  it('picks a suggested emoji and closes', async () => {
    const { user, onChange } = setup();
    await user.click(screen.getByRole('button', { name: 'Emoji de Maison' }));
    await user.click(screen.getByRole('button', { name: '🛒' }));
    expect(onChange).toHaveBeenCalledWith('🛒');
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('accepts any other emoji typed or pasted in the field', async () => {
    const { user, onChange } = setup();
    await user.click(screen.getByRole('button', { name: 'Emoji de Maison' }));
    const field = screen.getByRole('textbox', { name: 'Autre emoji' });
    fireEvent.change(field, { target: { value: '🦄' } });
    await user.click(screen.getByRole('button', { name: 'Valider' }));
    expect(onChange).toHaveBeenCalledWith('🦄');
  });

  it('refuses text in the field', async () => {
    const { user, onChange } = setup();
    await user.click(screen.getByRole('button', { name: 'Emoji de Maison' }));
    const field = screen.getByRole('textbox', { name: 'Autre emoji' });
    await user.type(field, 'ma{Enter}');
    expect(onChange).not.toHaveBeenCalled();
    expect(screen.getByText('Un seul emoji, pas de texte')).toBeInTheDocument();
  });

  it('removes the emoji', async () => {
    const { user, onChange } = setup('🏠');
    await user.click(screen.getByRole('button', { name: 'Emoji de Maison' }));
    await user.click(screen.getByRole('button', { name: "Retirer l'emoji" }));
    expect(onChange).toHaveBeenCalledWith(null);
  });

  it('offers no remove button when there is no emoji', async () => {
    const { user } = setup(null);
    await user.click(screen.getByRole('button', { name: 'Emoji de Maison' }));
    expect(screen.queryByRole('button', { name: "Retirer l'emoji" })).not.toBeInTheDocument();
  });

  it('closes on Escape without changing anything', async () => {
    const { user, onChange } = setup('🏠');
    await user.click(screen.getByRole('button', { name: 'Emoji de Maison' }));
    expect(screen.getByRole('dialog')).toBeInTheDocument();
    await user.keyboard('{Escape}');
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(onChange).not.toHaveBeenCalled();
  });

  it('browses the full list by group', async () => {
    const { user, onChange } = setup();
    await user.click(screen.getByRole('button', { name: 'Emoji de Maison' }));
    await user.click(screen.getByRole('button', { name: 'Nourriture et boissons' }));
    await user.click(await screen.findByRole('button', { name: 'chope' }));
    expect(onChange).toHaveBeenCalledWith('🍺');
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('goes back to the quick picks', async () => {
    const { user } = setup();
    await user.click(screen.getByRole('button', { name: 'Emoji de Maison' }));
    await user.click(screen.getByRole('button', { name: 'Drapeaux' }));
    await screen.findByRole('button', { name: /^drapeau\s?: France$/ });
    await user.click(screen.getByRole('button', { name: 'Suggestions' }));
    expect(screen.getByRole('button', { name: '🛒' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /^drapeau\s?: France$/ })).not.toBeInTheDocument();
  });

  it('searches every emoji by name or keyword', async () => {
    const { user, onChange } = setup();
    await user.click(screen.getByRole('button', { name: 'Emoji de Maison' }));
    await user.type(screen.getByRole('searchbox', { name: 'Rechercher un emoji' }), 'water');
    await user.click(await screen.findByRole('button', { name: 'goutte d’eau' }));
    expect(onChange).toHaveBeenCalledWith('💧');
  });

  it('says when the search finds nothing', async () => {
    const { user } = setup();
    await user.click(screen.getByRole('button', { name: 'Emoji de Maison' }));
    await user.type(screen.getByRole('searchbox', { name: 'Rechercher un emoji' }), 'zzzqx');
    expect(await screen.findByText('Aucun emoji trouvé')).toBeInTheDocument();
  });
});
